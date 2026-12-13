/**
 * Antigravity Context HUD - patcher.js
 *
 * Safely injects preload_hook.js (dist/preload.js) and main_hook.js (dist/main.js)
 * into Antigravity's app.asar.
 * Usage:
 *   node patcher.js [--restore] [--asar <path>]
 *   ELECTRON_RUN_AS_NODE=1 Antigravity.exe patcher.js [--restore] [--asar <path>]
 */
"use strict";

let fs;
try {
  fs = require("original-fs");
} catch (e) {
  fs = require("fs");
}
const path = require("path");
const crypto = require("crypto");
const os = require("os");

const VERSION = "1.3.7";
const START_MARKER = `// ==Antigravity Context HUD v${VERSION}==`;
const END_MARKER = `// ==/Antigravity Context HUD==`;
const LEGACY_START_PREFIX = "// ==Antigravity Context Bar Mod v";
const LEGACY_END_MARKER = "// ==/Antigravity Context Bar Mod==";
const JA_MARKER = "// Antigravity UI Japanese Localization Mod";
const HERE = __dirname;
const IS_MAC = process.platform === "darwin";

const DATA_DIR = IS_MAC
  ? path.join(os.homedir(), "Library", "Application Support", "antigravity-context-hud")
  : path.join(process.env.LOCALAPPDATA || os.homedir(), "antigravity-context-hud");

const BLOCK_SIZE = 4 * 1024 * 1024;

const args = process.argv.slice(2);
const restore = args.includes("--restore");
const asarArg = args.indexOf("--asar");

const installedAsar = IS_MAC
  ? path.join(os.homedir(), "Applications", "Antigravity.app", "Contents", "Resources", "app.asar")
  : path.join(process.env.LOCALAPPDATA || "", "Programs", "antigravity", "resources", "app.asar");

const defaultAsar = fs.existsSync(installedAsar)
  ? installedAsar
  : (IS_MAC
      ? path.join(path.dirname(process.execPath), "..", "Resources", "app.asar")
      : path.join(path.dirname(process.execPath), "resources", "app.asar"));

const asarPath = asarArg >= 0 ? args[asarArg + 1] : defaultAsar;

function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.appendFileSync(path.join(DATA_DIR, "patch.log"), line + "\n");
  } catch (e) {}
  console.log(msg);
}

function readArchive(file) {
  const buf = fs.readFileSync(file);
  const headerSize = buf.readUInt32LE(4);
  const strLen = buf.readUInt32LE(12);
  const jsonStr = buf.toString("utf8", 16, 16 + strLen);
  const header = JSON.parse(jsonStr);
  const dataOffset = 8 + headerSize;
  const data = buf.subarray(dataOffset);
  return { header, data };
}

function entry(header, relPath) {
  let node = header;
  for (const part of relPath.split("/")) {
    node = node.files && node.files[part];
    if (!node) return null;
  }
  return node;
}

function readRaw(arc, relPath) {
  const e = entry(arc.header, relPath);
  if (!e || e.unpacked || (!e.size && e.size !== 0)) return null;
  const off = Number(e.offset);
  return arc.data.subarray(off, off + e.size);
}

function extractFile(arc, relPath) {
  const raw = readRaw(arc, relPath);
  return raw ? raw.toString("utf8") : null;
}

function countFiles(node) {
  let n = 0;
  for (const k of Object.keys(node.files || {})) {
    n += 1 + countFiles(node.files[k]);
  }
  return n;
}

function calculateIntegrity(buffer) {
  const blocks = [];
  for (let i = 0; i < buffer.length; i += BLOCK_SIZE) {
    const chunk = buffer.subarray(i, Math.min(i + BLOCK_SIZE, buffer.length));
    blocks.push(crypto.createHash("sha256").update(chunk).digest("hex"));
  }
  return {
    algorithm: "SHA256",
    hash: crypto.createHash("sha256").update(buffer).digest("hex"),
    blockSize: BLOCK_SIZE,
    blocks,
  };
}

function stripHook(text) {
  const regex = /\n?\/\/ ==Antigravity Context (?:HUD|Bar Mod) v[\s\S]*?\/\/ ==\/Antigravity Context (?:HUD|Bar Mod)==\n?/g;
  return text.replace(regex, "");
}

function insertBeforeJaOrAppend(content, hookContent) {
  const base = stripHook(content);
  const jaIdx = base.indexOf(JA_MARKER);
  if (jaIdx !== -1) {
    return base.slice(0, jaIdx) + hookContent + "\n\n" + base.slice(jaIdx);
  }
  return base + "\n\n" + hookContent;
}

function asarIntegrityEnforced() {
  const bin = IS_MAC
    ? path.join(path.dirname(process.execPath), "..", "Frameworks", "Electron Framework.framework", "Electron Framework")
    : process.execPath;
  if (!fs.existsSync(bin)) return IS_MAC;
  const exe = fs.readFileSync(bin);
  const idx = exe.indexOf("dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX");
  if (idx < 0) return IS_MAC;
  const len = exe[idx + 33];
  return len > 4 && exe[idx + 34 + 4] === 0x31;
}

function buildArchive(arc, replacements) {
  const header = JSON.parse(JSON.stringify(arc.header));
  const chunks = [];
  let offset = 0;

  (function walk(node, prefix) {
    for (const name of Object.keys(node.files || {})) {
      const e = node.files[name];
      const p = prefix ? `${prefix}/${name}` : name;
      if (e.files) {
        walk(e, p);
        continue;
      }
      if (e.unpacked || e.link) continue;

      let body;
      if (p in replacements) {
        body = Buffer.from(replacements[p], "utf8");
        e.size = body.length;
        e.integrity = calculateIntegrity(body);
      } else {
        const off = Number(e.offset);
        body = arc.data.subarray(off, off + e.size);
      }
      e.offset = String(offset);
      chunks.push(body);
      offset += body.length;
    }
  })(header, "");

  const str = Buffer.from(JSON.stringify(header), "utf8");
  const pad = (4 - (str.length % 4)) % 4;
  const headerPickle = Buffer.alloc(8 + str.length + pad);
  headerPickle.writeUInt32LE(4 + str.length + pad, 0);
  headerPickle.writeUInt32LE(str.length, 4);
  str.copy(headerPickle, 8);

  const sizePickle = Buffer.alloc(8);
  sizePickle.writeUInt32LE(4, 0);
  sizePickle.writeUInt32LE(headerPickle.length, 4);

  return Buffer.concat([sizePickle, headerPickle, ...chunks]);
}

function writeAndVerifyArchive(targetAsar, origArc, replacements) {
  const out = buildArchive(origArc, replacements);
  const tmp = targetAsar + ".ctxbar-tmp";
  fs.writeFileSync(tmp, out);

  let ok = true;
  try {
    const check = readArchive(tmp);
    if (countFiles(check.header) !== countFiles(origArc.header)) {
      ok = false;
    }
    if (ok) {
      (function walk(node, prefix) {
        for (const name of Object.keys(node.files || {})) {
          if (!ok) return;
          const e = node.files[name];
          const p = prefix ? `${prefix}/${name}` : name;
          if (e.files) {
            walk(e, p);
            continue;
          }
          if (e.unpacked || e.link) continue;
          const want = p in replacements ? Buffer.from(replacements[p], "utf8") : readRaw(origArc, p);
          const actual = readRaw(check, p);
          if (!want || !actual || !actual.equals(want)) {
            ok = false;
            return;
          }
        }
      })(origArc.header, "");
    }
  } catch (e) {
    ok = false;
  }

  if (!ok) {
    try { fs.unlinkSync(tmp); } catch (e) {}
    throw new Error("Verification of patched asar failed. Original app.asar was not modified.");
  }

  try {
    fs.renameSync(tmp, targetAsar);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch (unlinkErr) {}
    throw e;
  }
}

function main() {
  if (!fs.existsSync(asarPath)) {
    log(`[ERROR] asar not found at: ${asarPath}`);
    process.exit(1);
  }

  if (!restore && asarArg < 0 && asarIntegrityEnforced()) {
    log("[ERROR] Electron asar integrity fuse is enabled in this build. Aborting safely.");
    process.exit(1);
  }

  log(`Reading asar: ${asarPath}`);
  const arc = readArchive(asarPath);

  const preloadContent = extractFile(arc, "dist/preload.js");
  if (!preloadContent) {
    log("[ERROR] dist/preload.js not found in asar");
    process.exit(1);
  }
  const mainContent = extractFile(arc, "dist/main.js");
  if (!mainContent) {
    log("[ERROR] dist/main.js not found in asar");
    process.exit(1);
  }

  if (restore) {
    log("Restoring: removing Antigravity Context HUD...");
    const hasPreload =
      preloadContent.includes(START_MARKER) ||
      preloadContent.includes(END_MARKER) ||
      preloadContent.includes(LEGACY_START_PREFIX) ||
      preloadContent.includes(LEGACY_END_MARKER);
    const hasMain =
      mainContent.includes(START_MARKER) ||
      mainContent.includes(END_MARKER) ||
      mainContent.includes(LEGACY_START_PREFIX) ||
      mainContent.includes(LEGACY_END_MARKER);
    if (!hasPreload && !hasMain) {
      log("Antigravity Context HUD is not installed. Nothing to restore.");
      process.exit(0);
    }
    const cleanPreload = stripHook(preloadContent);
    const cleanMain = stripHook(mainContent);
    writeAndVerifyArchive(asarPath, arc, {
      "dist/preload.js": cleanPreload,
      "dist/main.js": cleanMain,
    });
    log("[SUCCESS] Antigravity Context HUD removed successfully.");
    process.exit(0);
  }

  log("Applying Antigravity Context HUD...");
  const preloadHookFile = path.join(HERE, "preload_hook.js");
  const mainHookFile = path.join(HERE, "main_hook.js");
  if (!fs.existsSync(preloadHookFile)) {
    log(`[ERROR] preload_hook.js not found at: ${preloadHookFile}`);
    process.exit(1);
  }
  if (!fs.existsSync(mainHookFile)) {
    log(`[ERROR] main_hook.js not found at: ${mainHookFile}`);
    process.exit(1);
  }

  const preloadHook = fs.readFileSync(preloadHookFile, "utf8").trimEnd();
  const mainHook = fs.readFileSync(mainHookFile, "utf8").trimEnd();

  if (preloadContent.includes(JA_MARKER) || mainContent.includes(JA_MARKER)) {
    log("Detected Japanese Mod. Inserting Antigravity Context HUD before Japanese Mod...");
  }

  const newPreload = insertBeforeJaOrAppend(preloadContent, preloadHook);
  const newMain = insertBeforeJaOrAppend(mainContent, mainHook);

  writeAndVerifyArchive(asarPath, arc, {
    "dist/preload.js": newPreload,
    "dist/main.js": newMain,
  });
  log("[SUCCESS] Context HUD applied successfully.");
}

try {
  main();
} catch (err) {
  log(`[FATAL] ${err.stack || err.message}`);
  process.exit(1);
}
