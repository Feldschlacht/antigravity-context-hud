// ==Antigravity Context HUD v1.3.7==
;(function () {
  "use strict";

  if (globalThis.__AG_CONTEXT_BAR_MAIN_INIT__) return;
  globalThis.__AG_CONTEXT_BAR_MAIN_INIT__ = true;

  try {
    const { ipcMain, clipboard } = require("electron");
    const fs = require("fs");
    const path = require("path");
    const os = require("os");

    if (!ipcMain || typeof ipcMain.handle !== "function") return;

    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const BRAIN_DIR = path.join(os.homedir(), ".gemini", "antigravity", "brain");

    // 実測トークン数に基づく自動圧縮想定上限および注意しきい値 (Gemini 4 2倍化想定)
    const COMPACTION_TOKEN_EST = 512000;
    const WARN_ACTIVE_TOKENS = 350000;
    const QUOTA_WARN_TOKENS = 200000;
    const MIGRATE_TOTAL_STEPS = 900;

    // トークン未記録ログ向けのフォールバック目安値
    const FALLBACK_STEP_MEDIAN = 350;
    const FALLBACK_COMPACT_KB_MEDIAN = 520;
    const FALLBACK_WARN_ACTIVE_STEPS = 250;
    const FALLBACK_WARN_ACTIVE_COMPACT_KB = 370;

    const MAX_CACHE_ENTRIES = 30;
    const statsCache = new Map();

    function fromApp(event) {
      try {
        const frame = event && event.senderFrame;
        if (!frame || frame.parent) return false;
        const h = new URL(frame.url).hostname;
        return h === "127.0.0.1" || h === "localhost";
      } catch (e) {
        return false;
      }
    }

    function extractTokenInfo(obj) {
      if (!obj || (obj.input_tokens === undefined && obj.cache_read_tokens === undefined)) {
        return null;
      }
      const input = Number(obj.input_tokens) || 0;
      const cacheRead = Number(obj.cache_read_tokens) || 0;
      const output = Number(obj.output_tokens) || 0;
      return {
        input,
        cacheRead,
        output,
        promptTotal: input + cacheRead,
      };
    }

    function estimateTokens(text) {
      if (!text || typeof text !== "string") return 0;
      let ascii = 0;
      let nonAscii = 0;
      for (let i = 0; i < text.length; i++) {
        if (text.charCodeAt(i) < 128) {
          ascii++;
        } else {
          nonAscii++;
        }
      }
      return Math.round(ascii / 4 + nonAscii / 1.5);
    }

    function estimateToolTokens(content) {
      if (!content || typeof content !== "string") return 0;
      let est = estimateTokens(content);
      const TRUNC_RE = /<truncated\s+(\d+)\s+bytes>/gi;
      let m;
      while ((m = TRUNC_RE.exec(content)) !== null) {
        const bytes = Number(m[1]) || 0;
        if (bytes > 0) est += Math.round(bytes / 3);
      }
      return est;
    }

    function normalizeBreakdown(latestTotal, compactionsCount, initialBaselineRaw, firstPromptTotal, firstConvEst, toolEst, userEst, modelEst) {
      if (!latestTotal || latestTotal <= 0) return null;

      let baselineRaw = 0;
      let compactionRaw = 0;
      if (firstPromptTotal !== null) {
        if (compactionsCount === 0) {
          baselineRaw = Math.max(0, firstPromptTotal - firstConvEst);
        } else {
          const baseCap = initialBaselineRaw !== null ? initialBaselineRaw : Math.max(0, firstPromptTotal - firstConvEst);
          baselineRaw = Math.min(baseCap, firstPromptTotal);
          compactionRaw = Math.max(0, firstPromptTotal - firstConvEst - baselineRaw);
        }
      }

      const rawItems = [
        { key: "baseline", raw: baselineRaw },
        { key: "tool", raw: toolEst },
        { key: "user", raw: userEst },
        { key: "model", raw: modelEst },
      ];
      if (compactionsCount > 0 && compactionRaw > 0) {
        rawItems.push({ key: "compaction", raw: compactionRaw });
      }

      let rawSum = 0;
      for (let i = 0; i < rawItems.length; i++) {
        rawSum += rawItems[i].raw;
      }
      if (rawSum <= 0) return null;

      const result = [];
      let assignedSum = 0;
      let maxIdx = 0;
      for (let i = 0; i < rawItems.length; i++) {
        const ratio = rawItems[i].raw / rawSum;
        const tokens = Math.round(ratio * latestTotal);
        assignedSum += tokens;
        if (rawItems[i].raw > rawItems[maxIdx].raw) maxIdx = i;
        result.push({
          key: rawItems[i].key,
          tokens,
          pct: Math.round(ratio * 1000) / 10,
        });
      }

      const diff = latestTotal - assignedSum;
      if (diff !== 0 && result[maxIdx]) {
        result[maxIdx].tokens = Math.max(0, result[maxIdx].tokens + diff);
      }
      return result;
    }

    function parseTranscriptStats(convId, transcriptPath) {
      const MODEL_SETTING_RE = /Model Selection`?\s+from\s+.+?\s+to\s+([^\r\n]+?)(?:\.\s|\.$|\r|\n|<|$)/;
      const raw = fs.readFileSync(transcriptPath, "utf8");
      const lines = raw.split(/\r?\n/);

      let totalSteps = 0;
      let userTurns = 0;
      let modelTurns = 0;

      let activeSteps = 0;
      let activeCompactBytes = 0;
      let activeLastTokens = null;
      let hasTokenData = false;
      let exactModel = null;
      let settingModel = null;
      let activeLastModel = null;

      let activeInputSum = 0;
      let activeCacheReadSum = 0;
      let lastModelAt = null;
      let userEst = 0;
      let toolEst = 0;
      let modelEst = 0;
      let firstPromptTotal = null;
      let firstConvEst = 0;
      let initialBaselineRaw = null;
      let prevPlannerPrompt = null;
      let prevPlannerAtMs = null;
      let recentList = [];
      let turnStepCounts = {};
      let turnMeta = {};

      const compactions = [];

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!line || !line.trim()) continue;

        const lineIdx = totalSteps;
        totalSteps++;
        const cBytes = Buffer.byteLength(line, "utf8") + 1;

        try {
          const obj = JSON.parse(line);
          const stepIdx = obj.step_index !== undefined ? obj.step_index : lineIdx;

          if (obj.type === "CHECKPOINT") {
            const cpTok = extractTokenInfo(obj);
            if (cpTok) hasTokenData = true;
            compactions.push({
              stepIndex: stepIdx,
              deltaSteps: activeSteps,
              prevPromptTokens: activeLastTokens ? activeLastTokens.promptTotal : null,
              cpPromptTokens: cpTok ? cpTok.promptTotal : null,
              prevModel: activeLastModel || exactModel || settingModel || null,
              createdAt: obj.created_at || null,
            });
            activeSteps = 0;
            activeCompactBytes = 0;
            activeLastTokens = null;
            activeInputSum = 0;
            activeCacheReadSum = 0;
            lastModelAt = null;
            userEst = 0;
            toolEst = 0;
            modelEst = 0;
            firstPromptTotal = null;
            firstConvEst = 0;
            prevPlannerPrompt = null;
            prevPlannerAtMs = null;
            recentList = [];
            turnStepCounts = {};
            turnMeta = {};
          } else {
            activeSteps++;
            activeCompactBytes += cBytes;

            if (typeof obj.model === "string") {
              const mName = obj.model.trim();
              if (mName) {
                exactModel = mName;
                activeLastModel = mName;
              }
            }

            if (obj.type === "USER_INPUT") {
              userEst += estimateTokens(obj.content);
              if (Array.isArray(obj.media) && obj.media.length > 0) {
                userEst += obj.media.length * 1000;
              }
              if (typeof obj.content === "string" && obj.content.indexOf("Model Selection") !== -1) {
                const sm = MODEL_SETTING_RE.exec(obj.content);
                if (sm && sm[1]) {
                  settingModel = sm[1].replace(/`/g, "").trim();
                  if (!exactModel) {
                    activeLastModel = settingModel;
                  }
                }
              }
            } else if (obj.type === "GENERIC") {
              toolEst += estimateToolTokens(obj.content);
            }

            const tok = extractTokenInfo(obj);
            if (tok) {
              hasTokenData = true;
              if (firstPromptTotal === null) {
                firstPromptTotal = tok.promptTotal;
                firstConvEst = userEst + toolEst + modelEst;
                if (compactions.length === 0 && initialBaselineRaw === null) {
                  initialBaselineRaw = Math.max(0, firstPromptTotal - firstConvEst);
                }
              }
              activeLastTokens = {
                stepIndex: stepIdx,
                input: tok.input,
                cacheRead: tok.cacheRead,
                output: tok.output,
                promptTotal: tok.promptTotal,
              };
              activeInputSum += tok.input;
              activeCacheReadSum += tok.cacheRead;
              if (obj.created_at) lastModelAt = obj.created_at;

              if (obj.type === "PLANNER_RESPONSE") {
                const deltaPrompt = prevPlannerPrompt !== null ? tok.promptTotal - prevPlannerPrompt : null;
                const stepCacheRate = tok.promptTotal > 0 ? Math.round((tok.cacheRead / tok.promptTotal) * 1000) / 10 : 0;
                const tNo = userTurns;
                const stepCreatedAt = obj.created_at || null;
                const stepAtMs = stepCreatedAt ? Date.parse(stepCreatedAt) : NaN;
                const hasStepAtMs = Number.isFinite(stepAtMs);
                const prevStepGapMs = (prevPlannerAtMs !== null && hasStepAtMs)
                  ? Math.max(0, stepAtMs - prevPlannerAtMs)
                  : null;
                if (!turnMeta[tNo]) {
                  turnMeta[tNo] = {
                    firstAt: stepCreatedAt,
                    gapFromPrevTurnMs: prevStepGapMs,
                  };
                } else if (!turnMeta[tNo].firstAt && stepCreatedAt) {
                  turnMeta[tNo].firstAt = stepCreatedAt;
                  if (turnMeta[tNo].gapFromPrevTurnMs === null && prevStepGapMs !== null) {
                    turnMeta[tNo].gapFromPrevTurnMs = prevStepGapMs;
                  }
                }
                turnStepCounts[tNo] = (turnStepCounts[tNo] || 0) + 1;
                recentList.push({
                  stepIndex: stepIdx,
                  turnNumber: tNo,
                  model: (typeof obj.model === "string" && obj.model.trim()) ? obj.model.trim() : (activeLastModel || exactModel || settingModel || null),
                  promptTotal: tok.promptTotal,
                  cacheRead: tok.cacheRead,
                  deltaPrompt,
                  cacheRate: stepCacheRate,
                  output: tok.output,
                  createdAt: stepCreatedAt,
                  prevStepGapMs,
                });
                prevPlannerPrompt = tok.promptTotal;
                if (hasStepAtMs) {
                  prevPlannerAtMs = stepAtMs;
                }
              }
            }

            if (obj.type === "PLANNER_RESPONSE") {
              if (tok) {
                modelEst += tok.output;
              } else {
                modelEst += estimateTokens(obj.content) + estimateTokens(obj.thinking) + (obj.tool_calls ? estimateTokens(JSON.stringify(obj.tool_calls)) : 0);
              }
              modelTurns++;
            } else if (obj.type === "USER_INPUT" && obj.source === "USER_EXPLICIT") {
              userTurns++;
            }
          }
        } catch (e) {}
      }

      const activeCompactKb = +(activeCompactBytes / 1024).toFixed(1);

      let fillPercent = 0;
      let isActiveWindowHigh = false;

      if (hasTokenData) {
        const currentTokens = activeLastTokens ? activeLastTokens.promptTotal : 0;
        fillPercent = Math.min(999, Math.round((currentTokens / COMPACTION_TOKEN_EST) * 1000) / 10);
        isActiveWindowHigh = currentTokens >= WARN_ACTIVE_TOKENS;
      } else {
        const stepRatio = activeSteps / FALLBACK_STEP_MEDIAN;
        const sizeRatio = activeCompactKb / FALLBACK_COMPACT_KB_MEDIAN;
        fillPercent = Math.min(999, Math.round(Math.max(stepRatio, sizeRatio) * 1000) / 10);
        isActiveWindowHigh =
          activeSteps >= FALLBACK_WARN_ACTIVE_STEPS ||
          activeCompactKb >= FALLBACK_WARN_ACTIVE_COMPACT_KB;
      }

      const isQuotaHeavy = Boolean(hasTokenData && activeLastTokens && activeLastTokens.promptTotal >= QUOTA_WARN_TOKENS);
      let statusLevel = "healthy";
      if (
        compactions.length >= 2 ||
        totalSteps >= MIGRATE_TOTAL_STEPS ||
        (compactions.length === 1 && isActiveWindowHigh)
      ) {
        statusLevel = "migrate";
      } else if (compactions.length === 1 || isActiveWindowHigh) {
        statusLevel = "caution";
      } else if (isQuotaHeavy) {
        statusLevel = "heavy";
      }

      let cacheStats = null;
      if (hasTokenData && activeLastTokens) {
        const latestRate = activeLastTokens.promptTotal > 0
          ? Math.round((activeLastTokens.cacheRead / activeLastTokens.promptTotal) * 1000) / 10
          : 0;
        const sumPrompt = activeInputSum + activeCacheReadSum;
        const cumulativeRate = sumPrompt > 0
          ? Math.round((activeCacheReadSum / sumPrompt) * 1000) / 10
          : 0;
        cacheStats = {
          latestRate,
          cumulativeRate,
          lastModelAt,
        };
      }

      const breakdown = hasTokenData && activeLastTokens
        ? normalizeBreakdown(
            activeLastTokens.promptTotal,
            compactions.length,
            initialBaselineRaw,
            firstPromptTotal,
            firstConvEst,
            toolEst,
            userEst,
            modelEst
          )
        : null;

      const recentSteps = recentList.slice(-30).reverse().map((item) => {
        const tm = turnMeta[item.turnNumber] || null;
        return {
          stepIndex: item.stepIndex,
          turnNumber: item.turnNumber,
          turnTotalSteps: turnStepCounts[item.turnNumber] || 1,
          turnStartAt: tm ? tm.firstAt : null,
          turnGapMs: tm ? tm.gapFromPrevTurnMs : null,
          model: item.model,
          promptTotal: item.promptTotal,
          cacheRead: item.cacheRead,
          deltaPrompt: item.deltaPrompt,
          cacheRate: item.cacheRate,
          output: item.output,
          createdAt: item.createdAt,
          prevStepGapMs: item.prevStepGapMs,
        };
      });

      return {
        conversationId: convId,
        totalSteps,
        userTurns,
        modelTurns,
        activeSteps,
        activeCompactKb,
        hasTokenData,
        latestTokens: activeLastTokens,
        latestModel: exactModel || settingModel || null,
        fillPercent,
        compactionTokenEst: COMPACTION_TOKEN_EST,
        warnActiveTokens: WARN_ACTIVE_TOKENS,
        quotaWarnTokens: QUOTA_WARN_TOKENS,
        compactions,
        statusLevel,
        cacheStats,
        breakdown,
        recentSteps,
      };
    }

    function setCache(convId, entry) {
      if (statsCache.has(convId)) {
        statsCache.delete(convId);
      } else if (statsCache.size >= MAX_CACHE_ENTRIES) {
        const oldestKey = statsCache.keys().next().value;
        if (oldestKey !== undefined) statsCache.delete(oldestKey);
      }
      statsCache.set(convId, entry);
    }

    ipcMain.handle("ag-ctx-bar:get-stats", (event, convId) => {
      try {
        if (!fromApp(event)) return null;
        if (typeof convId !== "string" || !UUID_RE.test(convId)) return null;

        const transcriptPath = path.join(BRAIN_DIR, convId, ".system_generated", "logs", "transcript.jsonl");
        let stat;
        try {
          stat = fs.statSync(transcriptPath);
        } catch (e) {
          statsCache.delete(convId);
          return null;
        }
        if (!stat.isFile()) return null;

        const cached = statsCache.get(convId);
        if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
          return cached.result;
        }

        const result = parseTranscriptStats(convId, transcriptPath);
        setCache(convId, {
          mtimeMs: stat.mtimeMs,
          size: stat.size,
          result,
        });
        return result;
      } catch (e) {
        return null;
      }
    });

    ipcMain.handle("ag-ctx-bar:copy-text", (event, text) => {
      try {
        if (!fromApp(event)) return false;
        if (typeof text !== "string" || text.length === 0 || text.length > 10000) return false;
        if (!clipboard || typeof clipboard.writeText !== "function") return false;
        clipboard.writeText(text);
        return true;
      } catch (e) {
        return false;
      }
    });
  } catch (e) {
    console.error("[Antigravity-Context-HUD] main hook error:", e);
  }
})();
// ==/Antigravity Context HUD==
