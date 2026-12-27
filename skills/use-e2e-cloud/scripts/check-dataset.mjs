#!/usr/bin/env node
// Checks a JSONL training file before you pay for a GPU.
// Reads line by line, so large files are fine. Prints line numbers, never your data.

import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";

const USAGE = "Usage: node check-dataset.mjs <file.jsonl>";
const ROLES = new Set(["system", "user", "assistant", "tool"]);
const LONG_EXAMPLE_CHARACTERS = 32_000; // About 8,000 tokens of English.
const FEW_EXAMPLES = 50;
const LINES_SHOWN = 5;

const isFilled = (value) => typeof value === "string" && value.trim() !== "";

function chatProblem(messages) {
  if (!Array.isArray(messages) || messages.length === 0)
    return "messages is empty or not a list";
  if (messages.some((message) => !ROLES.has(message?.role))) {
    return "a message has a role other than system, user, assistant or tool";
  }
  const answers = messages.filter((message) => message.role === "assistant");
  if (answers.length === 0)
    return "no assistant message, so there is nothing to learn from";
  if (
    answers.some((answer) => !isFilled(answer.content) && !answer.tool_calls)
  ) {
    return "an assistant message is empty";
  }
  return null;
}

// Returns the format of one example, and what is wrong with it if anything.
export function checkExample(example) {
  if (
    example === null ||
    typeof example !== "object" ||
    Array.isArray(example)
  ) {
    return { format: "unknown", problem: "the line is not a JSON object" };
  }
  if ("messages" in example)
    return { format: "chat", problem: chatProblem(example.messages) };
  if ("instruction" in example) {
    const complete = isFilled(example.instruction) && isFilled(example.output);
    return {
      format: "instruction",
      problem: complete ? null : "instruction or output is empty",
    };
  }
  if ("prompt" in example) {
    const complete = isFilled(example.prompt) && isFilled(example.completion);
    return {
      format: "prompt",
      problem: complete ? null : "prompt or completion is empty",
    };
  }
  if ("text" in example) {
    return {
      format: "text",
      problem: isFilled(example.text) ? null : "text is empty",
    };
  }
  return {
    format: "unknown",
    problem: "no messages, instruction, prompt or text field",
  };
}

function parseLine(line) {
  try {
    return { example: JSON.parse(line) };
  } catch {
    return { problem: "not valid JSON" };
  }
}

function addTo(map, key, lineNumber) {
  if (!map.has(key)) map.set(key, []);
  map.get(key).push(lineNumber);
}

export async function checkFile(path) {
  const errors = new Map();
  const warnings = new Map();
  const formats = new Map();
  const seen = new Set();
  let examples = 0;
  let lineNumber = 0;

  const lines = createInterface({
    input: createReadStream(path),
    crlfDelay: Infinity,
  });
  for await (const rawLine of lines) {
    lineNumber += 1;
    const line = lineNumber === 1 ? rawLine.replace(/^\uFEFF/, "") : rawLine;
    if (line.trim() === "") continue;
    examples += 1;

    const parsed = parseLine(line);
    const { format, problem } = parsed.problem
      ? parsed
      : checkExample(parsed.example);
    if (problem) addTo(errors, problem, lineNumber);
    if (format && format !== "unknown") addTo(formats, format, lineNumber);

    const fingerprint = createHash("sha256")
      .update(line.trim())
      .digest("base64");
    if (seen.has(fingerprint))
      addTo(warnings, "repeats an earlier line", lineNumber);
    seen.add(fingerprint);
    if (line.length > LONG_EXAMPLE_CHARACTERS) {
      addTo(warnings, "very long, may be cut off in training", lineNumber);
    }
  }
  return { examples, errors, warnings, formats };
}

function printFindings(title, findings) {
  for (const [problem, lineNumbers] of findings) {
    const shown = lineNumbers.slice(0, LINES_SHOWN).join(", ");
    const more = lineNumbers.length > LINES_SHOWN ? ", ..." : "";
    console.log(
      `${title}: ${problem}. ${lineNumbers.length} line(s): ${shown}${more}`,
    );
  }
}

function printReport({ examples, errors, warnings, formats }) {
  const formatNames = [...formats.keys()].join(" and ") || "none recognised";
  console.log(`Examples: ${examples}. Format: ${formatNames}.`);
  printFindings("ERROR", errors);
  if (formats.size > 1) console.log("ERROR: the file mixes formats. Use one.");
  printFindings("WARNING", warnings);
  if (examples > 0 && examples < FEW_EXAMPLES) {
    console.log(
      `WARNING: only ${examples} examples. Fine-tuning usually needs a few hundred.`,
    );
  }
}

async function main() {
  const path = process.argv[2];
  if (!path || path === "--help" || path === "-h") {
    console.log(USAGE);
    process.exitCode = path ? 0 : 2;
    return;
  }

  const result = await checkFile(path);
  printReport(result);
  if (result.examples === 0) console.log("ERROR: the file is empty.");

  const isUsable =
    result.examples > 0 &&
    result.errors.size === 0 &&
    result.formats.size === 1;
  console.log(
    isUsable ? "OK: ready for training." : "NOT READY: fix the errors first.",
  );
  process.exitCode = isUsable ? 0 : 1;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`Could not read the file: ${error.message}`);
    process.exitCode = 2;
  });
}
