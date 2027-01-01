#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = path.resolve(PKG_ROOT, "..", "..");
// This package release was authored against a particular Onyx web source. The
// surrounding fork can move independently without silently changing its CSS or shims.
const { onyxSourceRevision } = JSON.parse(fs.readFileSync(path.join(PKG_ROOT, "package.json"), "utf8"));
if (!/^[0-9a-f]{40}$/.test(onyxSourceRevision)) throw new Error("Expected a full Onyx source commit");

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "onyx-chat-source-"));
const SOURCE_ROOT = path.join(scratch, "src");
const DEST_ROOT = path.join(PKG_ROOT, "src", "synced");
const SHIM_ROOT = path.join(PKG_ROOT, "src", "shims");
const STYLE_BUNDLE_TS = path.join(PKG_ROOT, "src", "styles", "onyxChatCss.ts");

const SEED_DIRS = [
  "components/chat",
  "app/app/message",
  "app/app/components/input",
];

const SEED_FILES = [
  "app/app/stores/useChatSessionStore.ts",
  "app/app/services/streamingModels.ts",
  "app/app/interfaces.ts",
];

const EXTRA_ALLOWED_FILES = new Set([
  "app/app/services/messageTree.ts",
  "app/app/services/packetUtils.ts",
  "app/app/services/thinkingTokens.ts",
  "app/app/services/actionUtils.ts",
]);

const ALLOWED_DEP_PREFIXES = ["lib", "refresh-components", "icons"];

const STYLE_SOURCES = [
  path.join(SOURCE_ROOT, "app", "css", "colors.css"),
  path.join(SOURCE_ROOT, "app", "app", "message", "custom-code-styles.css"),
  path.join(SOURCE_ROOT, "app", "app", "message", "thinkingBox", "ThinkingBox.css"),
];

const BASE_CHAT_CSS = `
:host {
  --onyx-chat-bg: #ffffff;
  --onyx-chat-border: #e6e6e6;
  --onyx-chat-text: #1a1a1a;
  --onyx-chat-muted: #666666;
  --onyx-chat-accent: #286df8;
  color: var(--onyx-chat-text);
  font-family: "Inter", "Segoe UI", sans-serif;
}

.onyx-chat-shell {
  box-sizing: border-box;
  display: grid;
  grid-template-rows: auto 1fr auto;
  border: 1px solid var(--onyx-chat-border);
  border-radius: 12px;
  background: var(--onyx-chat-bg);
  min-height: 420px;
  max-height: 100%;
  height: 100%;
}

.onyx-chat-header {
  padding: 12px 14px;
  border-bottom: 1px solid var(--onyx-chat-border);
  font-size: 14px;
  font-weight: 600;
}

.onyx-chat-history {
  overflow: auto;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.onyx-chat-bubble {
  max-width: 85%;
  padding: 10px 12px;
  border-radius: 10px;
  font-size: 14px;
  line-height: 1.45;
  white-space: pre-wrap;
  word-break: break-word;
}

.onyx-chat-bubble-user {
  margin-left: auto;
  background: #f2f7ff;
  border: 1px solid #d8e5ff;
}

.onyx-chat-bubble-assistant {
  margin-right: auto;
  background: #fafafa;
  border: 1px solid var(--onyx-chat-border);
}

.onyx-chat-bubble-error {
  margin-right: auto;
  border: 1px solid #f0c1c1;
  background: #fff6f6;
  color: #a10e0e;
}

.onyx-chat-form {
  border-top: 1px solid var(--onyx-chat-border);
  padding: 10px;
  display: grid;
  gap: 8px;
}

.onyx-chat-textarea {
  width: 100%;
  resize: vertical;
  min-height: 56px;
  max-height: 200px;
  border: 1px solid var(--onyx-chat-border);
  border-radius: 8px;
  padding: 10px;
  font: inherit;
  color: inherit;
}

.onyx-chat-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.onyx-chat-button {
  border: 1px solid var(--onyx-chat-accent);
  background: var(--onyx-chat-accent);
  color: #ffffff;
  border-radius: 8px;
  padding: 8px 12px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

.onyx-chat-button:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.onyx-chat-muted {
  color: var(--onyx-chat-muted);
  font-size: 12px;
}
`;

const MODULE_EXTENSIONS = [".ts", ".tsx", ".js", ".jsx", ".css"];
const COPYABLE_EXTENSIONS = new Set(MODULE_EXTENSIONS);

const IMPORT_FROM_RE = /(^|\n)\s*import\s+([\s\S]*?)\s+from\s+["']([^"']+)["'];?/g;
const IMPORT_SIDE_EFFECT_RE = /(^|\n)\s*import\s+["']([^"']+)["'];?/g;
const EXPORT_FROM_RE = /(^|\n)\s*export\s+(type\s+)?\{([\s\S]*?)\}\s+from\s+["']([^"']+)["'];?/g;
const EXPORT_ALL_FROM_RE = /(^|\n)\s*export\s+\*\s+from\s+["']([^"']+)["'];?/g;

const pending = [];
const pendingSet = new Set();
const copiedFiles = new Set();
const shimSpecs = new Map();

function toPosix(filePath) {
  return filePath.split(path.sep).join("/");
}

function fromSourceAbsToRel(absPath) {
  return toPosix(path.relative(SOURCE_ROOT, absPath));
}

function ensureDir(absDir) {
  fs.mkdirSync(absDir, { recursive: true });
}

function isCopyableFile(fileRel) {
  const ext = path.extname(fileRel);
  if (!COPYABLE_EXTENSIONS.has(ext)) {
    return false;
  }
  if (fileRel.includes("__tests__") || fileRel.includes(".test.")) {
    return false;
  }
  return true;
}

function shouldCopySourceRel(sourceRel) {
  if (SEED_FILES.includes(sourceRel) || EXTRA_ALLOWED_FILES.has(sourceRel)) {
    return true;
  }

  for (const seedDir of SEED_DIRS) {
    if (sourceRel === seedDir || sourceRel.startsWith(`${seedDir}/`)) {
      return true;
    }
  }

  for (const allowedPrefix of ALLOWED_DEP_PREFIXES) {
    if (sourceRel === allowedPrefix || sourceRel.startsWith(`${allowedPrefix}/`)) {
      return true;
    }
  }

  return false;
}

function enqueueSourceFile(sourceRel) {
  if (!isCopyableFile(sourceRel)) {
    return;
  }
  if (pendingSet.has(sourceRel) || copiedFiles.has(sourceRel)) {
    return;
  }
  pending.push(sourceRel);
  pendingSet.add(sourceRel);
}

function walkFiles(absDir) {
  const entries = fs.readdirSync(absDir, { withFileTypes: true });
  for (const entry of entries) {
    const absPath = path.join(absDir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(absPath);
      continue;
    }

    const rel = fromSourceAbsToRel(absPath);
    if (isCopyableFile(rel)) {
      enqueueSourceFile(rel);
    }
  }
}

function safeReadText(absPath) {
  return fs.readFileSync(absPath, "utf8");
}

function clearGeneratedRoots() {
  fs.rmSync(DEST_ROOT, { recursive: true, force: true });
  fs.rmSync(SHIM_ROOT, { recursive: true, force: true });
  ensureDir(DEST_ROOT);
  ensureDir(SHIM_ROOT);
}

function resolveSourceModule(baseRel) {
  const cleanBase = toPosix(baseRel.split("?")[0]?.split("#")[0] || baseRel);
  if (!cleanBase) {
    return null;
  }

  const directAbs = path.join(SOURCE_ROOT, cleanBase);
  if (fs.existsSync(directAbs) && fs.statSync(directAbs).isFile()) {
    return fromSourceAbsToRel(directAbs);
  }

  for (const ext of MODULE_EXTENSIONS) {
    const withExt = `${directAbs}${ext}`;
    if (fs.existsSync(withExt) && fs.statSync(withExt).isFile()) {
      return fromSourceAbsToRel(withExt);
    }
  }

  for (const ext of MODULE_EXTENSIONS) {
    const withIndex = path.join(directAbs, `index${ext}`);
    if (fs.existsSync(withIndex) && fs.statSync(withIndex).isFile()) {
      return fromSourceAbsToRel(withIndex);
    }
  }

  return null;
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function toImportPath(fromRel, toRel) {
  const fromDir = path.posix.dirname(fromRel);
  let relativePath = path.posix.relative(fromDir, toRel);
  if (!relativePath.startsWith(".")) {
    relativePath = `./${relativePath}`;
  }

  if (!relativePath.endsWith(".css")) {
    relativePath = relativePath.replace(/\.(tsx?|jsx?)$/, "");
  }

  return relativePath;
}

function parseNamedClause(rawClause, defaultToType) {
  const valueNames = new Set();
  const typeNames = new Set();
  const parts = rawClause
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);

  for (const partRaw of parts) {
    let part = partRaw;
    let isType = defaultToType;

    if (part.startsWith("type ")) {
      isType = true;
      part = part.slice("type ".length).trim();
    }

    const importedName = part.split(/\s+as\s+/)[0]?.trim();
    if (!importedName) {
      continue;
    }

    if (importedName === "default") {
      continue;
    }

    if (isType) {
      typeNames.add(importedName);
    } else {
      valueNames.add(importedName);
    }
  }

  return { valueNames, typeNames };
}

function parseImportClause(clause) {
  const compact = clause.replace(/\s+/g, " ").trim();
  const valueNames = new Set();
  const typeNames = new Set();

  let hasDefaultValue = false;

  if (!compact) {
    return { hasDefaultValue, valueNames, typeNames };
  }

  if (compact.startsWith("* as ")) {
    return { hasDefaultValue, valueNames, typeNames };
  }

  let defaultPart = compact;
  let namedPart = "";

  if (compact.includes("{")) {
    const start = compact.indexOf("{");
    const end = compact.lastIndexOf("}");
    defaultPart = compact.slice(0, start).replace(/,$/, "").trim();
    namedPart = compact.slice(start + 1, end).trim();
  }

  if (defaultPart) {
    if (!defaultPart.startsWith("type ") && !defaultPart.startsWith("* as ")) {
      hasDefaultValue = true;
    }
  }

  if (namedPart) {
    const parsed = parseNamedClause(namedPart, false);
    for (const valueName of parsed.valueNames) {
      valueNames.add(valueName);
    }
    for (const typeName of parsed.typeNames) {
      typeNames.add(typeName);
    }
  }

  return { hasDefaultValue, valueNames, typeNames };
}

function parseExportClause(clause, isTypeExport) {
  const parsed = parseNamedClause(clause, Boolean(isTypeExport));
  return {
    hasDefaultValue: false,
    valueNames: parsed.valueNames,
    typeNames: parsed.typeNames,
  };
}

function extractModuleRecords(content) {
  const records = [];

  for (const match of content.matchAll(IMPORT_FROM_RE)) {
    const clause = match[2]?.trim() || "";
    const specifier = match[3];
    records.push({
      specifier,
      parsed: parseImportClause(clause),
    });
  }

  for (const match of content.matchAll(IMPORT_SIDE_EFFECT_RE)) {
    const specifier = match[2];
    records.push({
      specifier,
      parsed: { hasDefaultValue: false, valueNames: new Set(), typeNames: new Set() },
    });
  }

  for (const match of content.matchAll(EXPORT_FROM_RE)) {
    const isTypeExport = Boolean(match[2]);
    const clause = match[3]?.trim() || "";
    const specifier = match[4];
    records.push({
      specifier,
      parsed: parseExportClause(clause, isTypeExport),
    });
  }

  for (const match of content.matchAll(EXPORT_ALL_FROM_RE)) {
    const specifier = match[2];
    records.push({
      specifier,
      parsed: { hasDefaultValue: false, valueNames: new Set(), typeNames: new Set() },
    });
  }

  return records;
}

function moduleKeyForUnresolved({ fromRel, specifier, resolvedRel }) {
  if (specifier.startsWith("@/")) {
    return specifier;
  }

  if (specifier.startsWith("@")) {
    return specifier;
  }

  if (resolvedRel) {
    return `@/${resolvedRel}`;
  }

  const fallback = toPosix(path.join(path.dirname(fromRel), specifier));
  return `@/${fallback}`;
}

function normalizeModuleKey(moduleKey) {
  if (moduleKey.startsWith("@/")) {
    const normalized = moduleKey
      .slice(2)
      .replace(/\.(tsx?|jsx?|css)$/, "");
    return `@/${normalized}`;
  }

  if (moduleKey.startsWith("@")) {
    return moduleKey.replace(/\.(tsx?|jsx?|css)$/, "");
  }

  return moduleKey;
}

function moduleKeyToShimRel(moduleKey) {
  if (moduleKey.startsWith("@/")) {
    const withoutPrefix = moduleKey.slice(2);
    const normalized = withoutPrefix.replace(/\.(tsx?|jsx?|css)$/, "");
    return toPosix(path.join("shims", `${normalized}.ts`));
  }

  const externalPart = moduleKey
    .replace(/^@/, "")
    .replace(/\.(tsx?|jsx?|css)$/, "")
    .replace(/[^A-Za-z0-9/_-]/g, "_");
  return toPosix(path.join("shims", "external", `${externalPart}.ts`));
}

function registerShim(moduleKey, parsed) {
  const normalizedModuleKey = normalizeModuleKey(moduleKey);

  const current = shimSpecs.get(normalizedModuleKey) || {
    hasDefaultValue: false,
    valueNames: new Set(),
    typeNames: new Set(),
  };

  current.hasDefaultValue = current.hasDefaultValue || parsed.hasDefaultValue;

  for (const valueName of parsed.valueNames) {
    current.valueNames.add(valueName);
  }
  for (const typeName of parsed.typeNames) {
    current.typeNames.add(typeName);
  }

  shimSpecs.set(normalizedModuleKey, current);
}

function resolveSpecifier(fromRel, specifier, parsed) {
  if (specifier.startsWith("@opal/")) {
    const moduleKey = moduleKeyForUnresolved({ fromRel, specifier, resolvedRel: null });
    registerShim(moduleKey, parsed);
    return {
      replacement: toImportPath(
        toPosix(path.join("synced", fromRel)),
        moduleKeyToShimRel(moduleKey)
      ),
    };
  }

  if (!specifier.startsWith(".") && !specifier.startsWith("@/")) {
    return { replacement: specifier };
  }

  let resolvedRel = null;

  if (specifier.startsWith("@/")) {
    resolvedRel = resolveSourceModule(specifier.slice(2));
  } else {
    const relativeBase = toPosix(path.join(path.dirname(fromRel), specifier));
    resolvedRel = resolveSourceModule(relativeBase);
  }

  if (resolvedRel && shouldCopySourceRel(resolvedRel)) {
    enqueueSourceFile(resolvedRel);
    return {
      replacement: toImportPath(
        toPosix(path.join("synced", fromRel)),
        toPosix(path.join("synced", resolvedRel))
      ),
    };
  }

  const moduleKey = moduleKeyForUnresolved({ fromRel, specifier, resolvedRel });
  registerShim(moduleKey, parsed);
  return {
    replacement: toImportPath(
      toPosix(path.join("synced", fromRel)),
      moduleKeyToShimRel(moduleKey)
    ),
  };
}

function rewriteContentImports(sourceRel, content) {
  const records = extractModuleRecords(content);
  if (records.length === 0) {
    return content;
  }

  let nextContent = content;
  const replacementMap = new Map();

  for (const record of records) {
    const resolution = resolveSpecifier(sourceRel, record.specifier, record.parsed);
    if (!resolution?.replacement || resolution.replacement === record.specifier) {
      continue;
    }

    replacementMap.set(record.specifier, resolution.replacement);
  }

  for (const [oldSpecifier, newSpecifier] of replacementMap) {
    const pattern = new RegExp(`(["'])${escapeRegex(oldSpecifier)}\\1`, "g");
    nextContent = nextContent.replace(pattern, (full, quote) => `${quote}${newSpecifier}${quote}`);
  }

  return nextContent;
}

function writeCopiedFile(sourceRel, content) {
  const destAbs = path.join(DEST_ROOT, sourceRel);
  ensureDir(path.dirname(destAbs));
  fs.writeFileSync(destAbs, content, "utf8");
}

function renderShimFile(moduleKey, spec) {
  const lines = [];
  lines.push("/* Auto-generated shim for synced Onyx chat sources. */");
  lines.push("function createShim(): any {");
  lines.push("  const fn = () => undefined;");
  lines.push("  return new Proxy(fn, {");
  lines.push("    get: () => createShim(),");
  lines.push("    apply: () => undefined,");
  lines.push("  });");
  lines.push("}");
  lines.push("");

  if (spec.hasDefaultValue) {
    lines.push("const defaultExport: any = createShim();");
    lines.push("export default defaultExport;");
    lines.push("");
  }

  const sortedValueNames = [...spec.valueNames].sort();
  const sortedTypeNames = [...spec.typeNames].sort();

  for (const name of sortedValueNames) {
    if (!/^[$A-Z_][0-9A-Z_$]*$/i.test(name)) {
      continue;
    }
    lines.push(`export const ${name}: any = createShim();`);
  }

  if (sortedValueNames.length > 0) {
    lines.push("");
  }

  for (const name of sortedTypeNames) {
    if (!/^[$A-Z_][0-9A-Z_$]*$/i.test(name)) {
      continue;
    }
    if (spec.valueNames.has(name)) {
      continue;
    }
    lines.push(`export interface ${name} {`);
    lines.push("  [key: string]: any;");
    lines.push("}");
    lines.push("");
  }

  lines.push(`export const __shimModuleKey = ${JSON.stringify(moduleKey)};`);

  return `${lines.join("\n")}\n`;
}

function writeShimFiles() {
  for (const [moduleKey, spec] of shimSpecs.entries()) {
    const shimRel = moduleKeyToShimRel(moduleKey);
    const shimAbs = path.join(PKG_ROOT, "src", shimRel);
    ensureDir(path.dirname(shimAbs));
    fs.writeFileSync(shimAbs, renderShimFile(moduleKey, spec), "utf8");
  }
}

function bundleChatCss() {
  const sections = [BASE_CHAT_CSS.trim()];

  for (const styleAbs of STYLE_SOURCES) {
    if (!fs.existsSync(styleAbs)) {
      continue;
    }
    const styleRel = path.posix.join("web/src", toPosix(path.relative(SOURCE_ROOT, styleAbs)));
    const content = safeReadText(styleAbs).trim();
    if (!content) {
      continue;
    }
    sections.push(`/* Source: ${styleRel} */\n${content}`);
  }

  const css = sections.join("\n\n");
  const escaped = css.replace(/`/g, "\\`").replace(/\$\{/g, "\\${");
  const tsContent = `export const ONYX_CHAT_CSS = \`${escaped}\`;\n`;

  ensureDir(path.dirname(STYLE_BUNDLE_TS));
  fs.writeFileSync(STYLE_BUNDLE_TS, tsContent, "utf8");
}

function writeManifest() {
  const manifestAbs = path.join(DEST_ROOT, "manifest.json");
  const copied = [...copiedFiles].sort();
  const shims = [...shimSpecs.keys()].sort();

  const manifest = {
    generated_at: new Date().toISOString(),
    source_root: "web/src",
    source_revision: onyxSourceRevision,
    copied_files: copied,
    shim_modules: shims,
  };

  fs.writeFileSync(manifestAbs, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
}

function initializeQueue() {
  for (const seedDir of SEED_DIRS) {
    const absSeedDir = path.join(SOURCE_ROOT, seedDir);
    if (fs.existsSync(absSeedDir)) {
      walkFiles(absSeedDir);
    }
  }

  for (const seedFile of SEED_FILES) {
    enqueueSourceFile(seedFile);
  }

  for (const extraFile of EXTRA_ALLOWED_FILES) {
    if (fs.existsSync(path.join(SOURCE_ROOT, extraFile))) {
      enqueueSourceFile(extraFile);
    }
  }
}

function processQueue() {
  while (pending.length > 0) {
    const sourceRel = pending.pop();
    if (!sourceRel) {
      continue;
    }
    pendingSet.delete(sourceRel);

    const sourceAbs = path.join(SOURCE_ROOT, sourceRel);
    if (!fs.existsSync(sourceAbs)) {
      continue;
    }

    let content = safeReadText(sourceAbs);
    if (!sourceRel.endsWith(".css")) {
      content = rewriteContentImports(sourceRel, content);
    }

    writeCopiedFile(sourceRel, content);
    copiedFiles.add(sourceRel);
  }
}

function main() {
  if (!fs.existsSync(SOURCE_ROOT)) {
    throw new Error(`Missing source root: ${SOURCE_ROOT}`);
  }

  clearGeneratedRoots();
  initializeQueue();
  processQueue();
  writeShimFiles();
  bundleChatCss();
  writeManifest();

  console.log(`[sync-chat-ui] copied ${copiedFiles.size} files`);
  console.log(`[sync-chat-ui] generated ${shimSpecs.size} shim modules`);
  console.log(`[sync-chat-ui] wrote style bundle: ${toPosix(path.relative(PKG_ROOT, STYLE_BUNDLE_TS))}`);
}

try {
  const stylesOnly = process.argv[2] === "--styles-only";
  const selected = stylesOnly ? STYLE_SOURCES.map((file) => toPosix(path.relative(SOURCE_ROOT, file))) : [];
  const archive = path.join(scratch, "web-source.tar");
  fs.mkdirSync(SOURCE_ROOT);
  execFileSync("git", ["-C", REPO_ROOT, "archive", "--format=tar", "--output", archive, onyxSourceRevision + ":web/src", ...selected]);
  execFileSync("tar", ["-xf", archive, "-C", SOURCE_ROOT]);
  if (stylesOnly) bundleChatCss();
  else main();
} catch (error) {
  console.error("[sync-chat-ui] failed", error);
  process.exitCode = 1;
} finally {
  fs.rmSync(scratch, { recursive: true, force: true });
}
