// ==Antigravity Context HUD v1.3.7==
;(function () {
  "use strict";
  if (typeof window === "undefined") return;

  try {
    const { ipcRenderer, contextBridge } = require("electron");
    if (contextBridge && typeof contextBridge.exposeInMainWorld === "function") {
      try {
        contextBridge.exposeInMainWorld("__agContextBarBridge", {
          getStats: (convId) => ipcRenderer.invoke("ag-ctx-bar:get-stats", convId),
          copyText: (text) => ipcRenderer.invoke("ag-ctx-bar:copy-text", text),
        });
      } catch (e) {}
    }
  } catch (e) {}

  const SCRIPT_ID = "ag-context-bar-injected-script";
  const existing = document.getElementById(SCRIPT_ID);
  if (existing) {
    existing.remove();
  }

  const script = document.createElement("script");
  script.id = SCRIPT_ID;
  script.textContent = `
    (function () {
      "use strict";
      if (location.hostname !== "127.0.0.1" && location.hostname !== "localhost") return;

      if (typeof window.__AG_CONTEXT_BAR_CLEANUP__ === "function") {
        try { window.__AG_CONTEXT_BAR_CLEANUP__(); } catch (e) {}
      }

      const BAR_ID = "ag-context-bar-root";
      const PANEL_ID = "ag-context-panel-root";
      const STYLE_ID = "ag-context-panel-style";
      const STEPS_SCROLL_ID = "ag-context-panel-steps";
      const QUOTA_HUD_ID = "ag-quota-hud-root";
      const STORAGE_KEY_COLLAPSED = "ag-ctx-panel-collapsed";
      const UUID_RE = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;
      const RPC_BODY_ID_RE = /"(?:cascadeId|conversationId|trajectoryId)"\\s*:\\s*"([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})"/i;

      let isDestroyed = false;
      let isPanelCollapsed = false;
      try {
        isPanelCollapsed = localStorage.getItem(STORAGE_KEY_COLLAPSED) === "true";
      } catch (e) {}

      let currentConvId = null;
      let lastRpcConvId = null;
      let lastStats = null;
      let lastPanelSig = "";
      let inFlight = false;
      let rpcMetaCache = {};
      let rpcMetaInFlight = {};
      let refreshTimer = null;
      let mountRaf = 0;
      let copyFeedbackText = "";
      let copyFeedbackUntil = 0;
      let copyResetTimer = null;

      const COLORS = {
        healthy: "#4ade80",
        heavy: "#facc15",
        caution: "#f97316",
        migrate: "#f87171",
      };

      const BREAKDOWN_COLORS = {
        sys: "#64748b",
        custom: "#a78bfa",
        tools: "#38bdf8",
        chat: "#34d399",
        baseline: "#64748b",
        tool: "#38bdf8",
        user: "#a78bfa",
        model: "#34d399",
        compaction: "#fbbf24",
      };

      const TEXTS = {
        ja: {
          compactionLabel: "圧縮 ",
          compactionUnit: "回",
          compactionShortBadge: function (n) {
            return "圧縮" + n;
          },
          copy: "コピー",
          copied: "コピー済",
          copyFailed: "失敗",
          statusHealthy: "良好",
          statusHeavy: "肥大注意",
          statusCaution: "圧縮注意",
          statusMigrate: "移行推奨",
          panelTitle: "コンテキスト",
          panelCollapseTip: "折り畳む",
          panelExpandTip: "クリックでコンテキスト詳細を展開",
          cacheShort: "キャッシュ",
          cacheCumShort: function (r) {
            return "(累計 " + r + "%)";
          },
          cacheTipMulti: function (firstR, turnR, cumR, count) {
            return "キャッシュ 初手 " + firstR + "% / ターン " + turnR + "% (累計 " + cumR + "% · " + count + " steps)";
          },
          cacheTipSingle: function (latestR, cumR) {
            return "キャッシュ " + latestR + "% (累計 " + cumR + "%)";
          },
          cacheDotTip: function (isFirst, step, model, rateStr, tokStr) {
            return (isFirst ? "初手 " : "") + "#" + step + (model ? " " + model : "") + " / キャッシュ " + rateStr + "% (" + tokStr + ")";
          },
          elapsedUnderMinShort: "1分未満",
          elapsedMinShort: function (m) {
            return m + "分前";
          },
          elapsedHourMinShort: function (h, m) {
            return h + "時間" + (m > 0 ? m + "分" : "") + "前";
          },
          elapsedHourCompact: function (h) {
            return h + "時間前";
          },
          elapsedDayHourShort: function (d, h) {
            return d + "日" + (h > 0 ? h + "時間" : "") + "前";
          },
          elapsedDayCompact: function (d) {
            return d + "日前";
          },
          catSys: "システム",
          catCustom: "ルール・スキル",
          catTools: "ツール・MCP",
          catChat: "会話",
          catBaseline: "固定枠",
          catTool: "ツール",
          catUser: "入力",
          catModel: "AI",
          catCompaction: "圧縮引継",
          recentTitle: "直近ステップ",
          stepsUnit: " steps",
          turnHeaderShort: function (turnNo, total) {
            return "Turn " + turnNo + " · 計" + total + "回";
          },
          compactionBadge: function (n) {
            return "自動圧縮 " + n + "回発生";
          },
          compactionRow: function (step, delta, prevTokStr) {
            return "#" + step + " (区間 " + delta + " steps" + (prevTokStr ? " / 直前 " + prevTokStr : "") + ")";
          },
          tickQuotaWarn: function (tokStr, pctStr) {
            return tokStr + " tokens (" + pctStr + "%): Quota消費増大に注意";
          },
          tickCompactionWarn: function (tokStr, pctStr) {
            return tokStr + " tokens (" + pctStr + "%): 自動圧縮注意ライン";
          },
          stepTooltip: function (step, model, tokStr, deltaStr, cacheRate, outStr, timeStr, gapStr) {
            return (
              "#" + step +
              (model ? " " + model : "") +
              (timeStr ? " [" + timeStr + (gapStr ? " / " + gapStr : "") + "]" : "") +
              " / 入力 " + tokStr +
              (deltaStr ? " (" + deltaStr + ")" : "") +
              " / キャッシュ " + cacheRate + "%" +
              " / out " + outStr
            );
          },
          noTokenDataShort: "トークン未記録 (ステップ基準)",
        },
        en: {
          compactionLabel: "Compactions: ",
          compactionUnit: "",
          compactionShortBadge: function (n) {
            return "C:" + n;
          },
          copy: "Copy",
          copied: "Copied",
          copyFailed: "Failed",
          statusHealthy: "Healthy",
          statusHeavy: "Heavy",
          statusCaution: "Caution",
          statusMigrate: "Migrate",
          panelTitle: "Context",
          panelCollapseTip: "Collapse",
          panelExpandTip: "Click to expand context details",
          cacheShort: "Cache",
          cacheCumShort: function (r) {
            return "(Total " + r + "%)";
          },
          cacheTipMulti: function (firstR, turnR, cumR, count) {
            return "Cache 1st " + firstR + "% / Turn " + turnR + "% (Total " + cumR + "% · " + count + " steps)";
          },
          cacheTipSingle: function (latestR, cumR) {
            return "Cache " + latestR + "% (Total " + cumR + "%)";
          },
          cacheDotTip: function (isFirst, step, model, rateStr, tokStr) {
            return (isFirst ? "1st " : "") + "#" + step + (model ? " " + model : "") + " / Cache " + rateStr + "% (" + tokStr + ")";
          },
          elapsedUnderMinShort: "<1m",
          elapsedMinShort: function (m) {
            return m + "m ago";
          },
          elapsedHourMinShort: function (h, m) {
            return h + "h" + (m > 0 ? m + "m" : "") + " ago";
          },
          elapsedHourCompact: function (h) {
            return h + "h ago";
          },
          elapsedDayHourShort: function (d, h) {
            return d + "d" + (h > 0 ? h + "h" : "") + " ago";
          },
          elapsedDayCompact: function (d) {
            return d + "d ago";
          },
          catSys: "System",
          catCustom: "Rules/Skills",
          catTools: "Tools/MCP",
          catChat: "Chat",
          catBaseline: "Baseline",
          catTool: "Tool",
          catUser: "User",
          catModel: "AI",
          catCompaction: "Compacted",
          recentTitle: "Recent steps",
          stepsUnit: " steps",
          turnHeaderShort: function (turnNo, total) {
            return "Turn " + turnNo + " · " + total + (total === 1 ? " step" : " steps");
          },
          compactionBadge: function (n) {
            return n + (n === 1 ? " compaction" : " compactions");
          },
          compactionRow: function (step, delta, prevTokStr) {
            return "#" + step + " (" + delta + " steps" + (prevTokStr ? " / prev " + prevTokStr : "") + ")";
          },
          tickQuotaWarn: function (tokStr, pctStr) {
            return tokStr + " tokens (" + pctStr + "%): Higher Quota usage";
          },
          tickCompactionWarn: function (tokStr, pctStr) {
            return tokStr + " tokens (" + pctStr + "%): Compaction caution";
          },
          stepTooltip: function (step, model, tokStr, deltaStr, cacheRate, outStr, timeStr, gapStr) {
            return (
              "#" + step +
              (model ? " " + model : "") +
              (timeStr ? " [" + timeStr + (gapStr ? " / " + gapStr : "") + "]" : "") +
              " / In " + tokStr +
              (deltaStr ? " (" + deltaStr + ")" : "") +
              " / Cache " + cacheRate + "%" +
              " / out " + outStr
            );
          },
          noTokenDataShort: "No token data (step fallback)",
        },
      };

      function shortEffort(rawEffort) {
        if (!rawEffort) return "";
        var e = rawEffort.toLowerCase().replace(/[^a-z]/g, "");
        if (e === "xhigh" || e === "extrahigh") return "(XH)";
        if (e === "high") return "(H)";
        if (e === "medium" || e === "med") return "(M)";
        if (e === "low") return "(L)";
        return "";
      }

      function capWord(w) {
        return w ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : "";
      }

      function formatShortModel(raw) {
        if (!raw || typeof raw !== "string") return "";
        var s = raw.trim();
        if (!s) return "";
        if (s === "gemini-pro-orchestrator-neon") return "Orch(Neon)";
        if (s === "gemini-pro-orchestrator-g1-pro") return "Orch(Pro)";
        if (s === "gemini-flash-worker-agy") return "Worker";

        var orchM = /^gemini-pro-orchestrator-(.+)$/i.exec(s);
        if (orchM) {
          var sub = orchM[1].replace(/^g[0-9]+-/i, "");
          return "Orch(" + capWord(sub) + ")";
        }

        var g4M = /^gemini-4-([a-z0-9]+)(?:-(xhigh|extra-high|high|medium|low))?$/i.exec(s);
        if (g4M) {
          return capWord(g4M[1]) + shortEffort(g4M[2]);
        }

        var gVerM = /^gemini-([0-9]+(?:[.-][0-9]+)?)-([a-z0-9]+)(?:-(xhigh|extra-high|high|medium|low))?$/i.exec(s);
        if (gVerM) {
          var gVer = gVerM[1].replace(/-/g, ".");
          return gVer + " " + capWord(gVerM[2]) + shortEffort(gVerM[3]);
        }

        var claudeM1 = /^claude-(opus|sonnet|haiku)-([0-9]+(?:[.-][0-9]+)?)(?:-(xhigh|extra-high|high|medium|low))?(?:-[a-z0-9]+)*$/i.exec(s);
        if (claudeM1) {
          var cVer1 = claudeM1[2].replace(/-/g, ".");
          return capWord(claudeM1[1]) + " " + cVer1 + shortEffort(claudeM1[3]);
        }

        var claudeM2 = /^claude-([0-9]+(?:[.-][0-9]+)?)-(opus|sonnet|haiku)(?:-(xhigh|extra-high|high|medium|low))?(?:-[a-z0-9]+)*$/i.exec(s);
        if (claudeM2) {
          var cVer2 = claudeM2[1].replace(/-/g, ".");
          return capWord(claudeM2[2]) + " " + cVer2 + shortEffort(claudeM2[3]);
        }

        var setOrchM = /^Orchestrator[ ]*[(]([^)]+)[)]$/i.exec(s);
        if (setOrchM) {
          var inner1 = setOrchM[1].trim();
          var shortInner1 = /^[A-Za-z0-9]+$/.test(inner1) ? inner1 : formatShortModel(inner1);
          return "Orch(" + shortInner1 + ")";
        }

        var setOrchM2 = /^Orchestrator[ ]+(.+)$/i.exec(s);
        if (setOrchM2) {
          return "Orch(" + formatShortModel(setOrchM2[1].trim()) + ")";
        }

        var setG4M = /^Gemini[ ]*4[ ]+([A-Za-z0-9]+)(?:[ ]*[(]?(XHigh|Extra[ ]*High|High|Medium|Low)[)]?)?$/i.exec(s);
        if (setG4M) {
          return capWord(setG4M[1]) + shortEffort(setG4M[2]);
        }

        var setOtherM = /^Gemini[ ]+([0-9.]+)[ ]+([A-Za-z0-9]+)(?:[ ]*[(]?(XHigh|Extra[ ]*High|High|Medium|Low)[)]?)?$/i.exec(s);
        if (setOtherM) {
          return setOtherM[1] + " " + capWord(setOtherM[2]) + shortEffort(setOtherM[3]);
        }

        var setClaudeM = /^Claude[ ]+(Opus|Sonnet|Haiku)[ ]+([0-9.]+)(?:[ ]*[(]?(XHigh|Extra[ ]*High|High|Medium|Low)[)]?)?$/i.exec(s);
        if (setClaudeM) {
          return capWord(setClaudeM[1]) + " " + setClaudeM[2] + shortEffort(setClaudeM[3]);
        }

        var gptM = /^gpt-oss-([0-9]+b)(?:-(xhigh|extra-high|high|medium|low))?$/i.exec(s);
        if (gptM) {
          return "GPT-" + gptM[1].toUpperCase() + shortEffort(gptM[2]);
        }

        var setGptM = /^GPT-OSS[ ]+([0-9]+B)(?:[ ]*[(]?(XHigh|Extra[ ]*High|High|Medium|Low)[)]?)?$/i.exec(s);
        if (setGptM) {
          return "GPT-" + setGptM[1].toUpperCase() + shortEffort(setGptM[2]);
        }

        var compact = s.replace(/^gemini[- ]+/i, "");
        return compact.length > 18 ? compact.slice(0, 17) + "..." : compact;
      }

      function getLocale() {
        if (window.__agyUiLang === "en" || window.__AG_QUOTA_HUD_LANG__ === "en") return "en";
        if (window.__agyUiLang === "ja" || window.__AG_QUOTA_HUD_LANG__ === "ja") return "ja";
        var buttons = document.querySelectorAll("button");
        for (var i = 0; i < buttons.length; i++) {
          if ((buttons[i].textContent || "").indexOf("設定") !== -1) return "ja";
        }
        if (navigator.language && navigator.language.toLowerCase().indexOf("ja") === 0) {
          return "ja";
        }
        return "en";
      }

      function fmtNum(n) {
        return Number(n || 0).toLocaleString("en-US");
      }

      function fmtCompactTok(n) {
        var v = Number(n || 0);
        if (Math.abs(v) >= 1000) {
          return (v / 1000).toFixed(1) + "k";
        }
        return String(Math.round(v));
      }

      function fmtSignedDelta(d) {
        if (d === null || d === undefined) return "";
        var sign = d >= 0 ? "+" : "-";
        var abs = Math.abs(d);
        if (abs >= 1000) return sign + (abs / 1000).toFixed(1) + "k";
        return sign + Math.round(abs);
      }

      function getCacheRateColor(rate) {
        var r = Number(rate || 0);
        if (r >= 80) return COLORS.healthy;
        if (r >= 50) return COLORS.heavy;
        return COLORS.caution;
      }

      function getStatusLabel(level, t) {
        if (level === "migrate") return t.statusMigrate;
        if (level === "caution") return t.statusCaution;
        if (level === "heavy") return t.statusHeavy;
        return t.statusHealthy;
      }

      function getElapsedInfo(isoStr, t) {
        if (!isoStr) return { text: "", compactText: "", minutes: -1, isStale: false };
        try {
          var ms = Date.now() - new Date(isoStr).getTime();
          if (isNaN(ms) || ms < 0) return { text: "", compactText: "", minutes: -1, isStale: false };
          var mins = Math.floor(ms / 60000);
          var text = "";
          var compactText = "";
          if (mins < 1) {
            text = t.elapsedUnderMinShort;
            compactText = t.elapsedUnderMinShort;
          } else if (mins < 60) {
            text = t.elapsedMinShort(mins);
            compactText = text;
          } else if (mins < 1440) {
            var hrs = Math.floor(mins / 60);
            text = t.elapsedHourMinShort(hrs, mins % 60);
            compactText = t.elapsedHourCompact(hrs);
          } else {
            var days = Math.floor(mins / 1440);
            var remHrs = Math.floor((mins % 1440) / 60);
            text = t.elapsedDayHourShort(days, remHrs);
            compactText = t.elapsedDayCompact(days);
          }
          return { text: text, compactText: compactText, minutes: mins, isStale: mins >= 5 };
        } catch (e) {
          return { text: "", compactText: "", minutes: -1, isStale: false };
        }
      }

      function pad2(n) {
        return n < 10 ? "0" + n : String(n);
      }

      function formatClockHm(isoStr) {
        if (!isoStr) return "";
        try {
          var d = new Date(isoStr);
          if (isNaN(d.getTime())) return "";
          return pad2(d.getHours()) + ":" + pad2(d.getMinutes());
        } catch (e) {
          return "";
        }
      }

      function formatClockHms(isoStr) {
        if (!isoStr) return "";
        try {
          var d = new Date(isoStr);
          if (isNaN(d.getTime())) return "";
          return pad2(d.getHours()) + ":" + pad2(d.getMinutes()) + ":" + pad2(d.getSeconds());
        } catch (e) {
          return "";
        }
      }

      function formatGapCompact(ms, minOnlyStale) {
        if (ms === null || ms === undefined || isNaN(ms) || ms < 0) return "";
        var totalSec = Math.floor(ms / 1000);
        var totalMin = Math.floor(totalSec / 60);
        if (minOnlyStale && totalMin < 5) return "";
        if (totalMin < 1) {
          return "+" + totalSec + "s";
        }
        if (totalMin < 60) {
          return "+" + totalMin + "m";
        }
        var totalHours = Math.floor(totalMin / 60);
        var remMin = totalMin % 60;
        if (totalHours < 24) {
          return "+" + totalHours + "h" + (remMin > 0 ? remMin + "m" : "");
        }
        var days = Math.floor(totalHours / 24);
        var remHours = totalHours % 24;
        return "+" + days + "d" + (remHours > 0 ? remHours + "h" : "");
      }

      function extractUuid(text) {
        if (!text || typeof text !== "string") return null;
        var m = UUID_RE.exec(text);
        return m ? m[1].toLowerCase() : null;
      }

      function isVisible(el) {
        if (!el || !el.isConnected) return false;
        var r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      }

      function detectConversationId() {
        var urlId = extractUuid(location.pathname + " " + location.search + " " + location.hash);
        if (urlId) return urlId;

        var newConvTrigger = document.querySelector('[data-testid="project-selector-trigger"]');
        if (isVisible(newConvTrigger)) {
          return null;
        }

        var sidebarLinks = document.querySelectorAll(
          ':is(div[style*="width: clamp(256px"], [data-testid="sidebar-split"] > div:first-child) :is(a[aria-current="page"], a.bg-background, [data-active="true"] a)'
        );
        for (var i = 0; i < sidebarLinks.length; i++) {
          var link = sidebarLinks[i];
          var hrefId = extractUuid(link.getAttribute("href") || "");
          if (hrefId) return hrefId;
          var attrs = link.getAttributeNames ? link.getAttributeNames() : [];
          for (var j = 0; j < attrs.length; j++) {
            var attrId = extractUuid(link.getAttribute(attrs[j]) || "");
            if (attrId) return attrId;
          }
        }

        return lastRpcConvId;
      }

      function scheduleRefresh(delayMs) {
        if (isDestroyed) return;
        clearTimeout(refreshTimer);
        refreshTimer = setTimeout(function () {
          refresh(false);
        }, delayMs);
      }

      // Non-destructive fetch hook for detecting active cascadeId from single-conversation RPCs
      if (!window.__agCtxBarOrigFetch && typeof window.fetch === "function") {
        window.__agCtxBarOrigFetch = window.fetch.bind(window);
      }
      if (!window.__agCtxBarFetchWrapped && typeof window.fetch === "function") {
        window.__agCtxBarFetchWrapped = true;
        var origFetch = window.fetch;
        window.fetch = function (input, init) {
          try {
            if (!isDestroyed) {
              var reqUrl = typeof input === "string" ? input : (input && input.url ? String(input.url) : "");
              var reqMethod = ((init && init.method) || (input && input.method) || "GET").toUpperCase();
              if (
                reqMethod === "POST" &&
                reqUrl.indexOf("/exa.language_server_pb.LanguageServerService/") !== -1 &&
                reqUrl.indexOf("GetAllCascadeTrajectories") === -1 &&
                reqUrl.indexOf("RetrieveUserQuotaSummary") === -1 &&
                init &&
                typeof init.body === "string"
              ) {
                var m = RPC_BODY_ID_RE.exec(init.body);
                if (m && m[1]) {
                  var rpcId = m[1].toLowerCase();
                  if (rpcId !== lastRpcConvId) {
                    lastRpcConvId = rpcId;
                    scheduleRefresh(120);
                  }
                }
              }
            }
          } catch (e) {}
          return origFetch.apply(this, arguments);
        };
      }

      function classifyTokenGroup(group) {
        var t = group && group.type !== undefined ? group.type : "";
        var tStr = String(t).toUpperCase();
        if (t === 1 || tStr === "TOKEN_TYPE_SYSTEM_PROMPT") return "sys";
        if (t === 2 || t === 4 || tStr === "TOKEN_TYPE_TOOLS" || tStr === "TOKEN_TYPE_MCP_TOOLS") return "tools";
        if (t === 7 || tStr === "TOKEN_TYPE_CHAT_MESSAGES") return "chat";
        if (
          t === 3 || t === 5 || t === 6 || t === 8 || t === 9 || t === 10 ||
          tStr === "TOKEN_TYPE_RULES" ||
          tStr === "TOKEN_TYPE_SKILLS" ||
          tStr === "TOKEN_TYPE_SUBAGENTS" ||
          tStr === "TOKEN_TYPE_WORKFLOWS" ||
          tStr === "TOKEN_TYPE_PLUGINS" ||
          tStr === "TOKEN_TYPE_FLOWS"
        ) {
          return "custom";
        }
        var nameLower = String((group && group.name) || "").toLowerCase();
        if (nameLower.indexOf("system") !== -1) return "sys";
        if (nameLower.indexOf("tool") !== -1 || nameLower.indexOf("mcp") !== -1) return "tools";
        if (nameLower.indexOf("chat") !== -1 || nameLower.indexOf("message") !== -1) return "chat";
        var srcStr = String((group && group.source) || "").toUpperCase();
        if (group && (group.source === 2 || srcStr === "TOKEN_SOURCE_USER")) return "chat";
        return "custom";
      }

      function shortGroupLabel(group) {
        var name = String((group && group.name) || "").trim();
        if (name) return name;
        var tStr = String((group && group.type) || "").replace(/^TOKEN_TYPE_/i, "");
        return tStr ? tStr.toLowerCase().replace(/_/g, " ") : "other";
      }

      function parseTokenBreakdownGroups(tokenBreakdown) {
        var groups = tokenBreakdown && Array.isArray(tokenBreakdown.groups) ? tokenBreakdown.groups : null;
        if (!groups || groups.length === 0) return null;

        var buckets = {
          sys: { key: "sys", tokens: 0, parts: [] },
          custom: { key: "custom", tokens: 0, parts: [] },
          tools: { key: "tools", tokens: 0, parts: [] },
          chat: { key: "chat", tokens: 0, parts: [] },
        };
        var order = ["sys", "custom", "tools", "chat"];
        var total = 0;

        for (var i = 0; i < groups.length; i++) {
          var g = groups[i];
          if (!g) continue;
          var tok = Number(g.numTokens !== undefined ? g.numTokens : g.num_tokens) || 0;
          if (tok <= 0) continue;
          var bucketKey = classifyTokenGroup(g);
          var b = buckets[bucketKey];
          b.tokens += tok;
          b.parts.push({ label: shortGroupLabel(g), tokens: tok });
          total += tok;
        }
        if (total <= 0) return null;

        var result = [];
        for (var oi = 0; oi < order.length; oi++) {
          var item = buckets[order[oi]];
          if (item.tokens <= 0) continue;
          var pct = Math.round((item.tokens / total) * 1000) / 10;
          var detail = "";
          if (item.parts.length > 1) {
            item.parts.sort(function (a, b) { return b.tokens - a.tokens; });
            var partStrs = [];
            for (var pi = 0; pi < Math.min(item.parts.length, 4); pi++) {
              partStrs.push(item.parts[pi].label + " " + fmtCompactTok(item.parts[pi].tokens));
            }
            detail = partStrs.join(" / ");
          }
          result.push({
            key: item.key,
            tokens: item.tokens,
            pct: pct,
            detail: detail,
          });
        }
        return result.length > 0 ? result : null;
      }

      function extractContextWindowMetadata(rpcJson) {
        if (!rpcJson || typeof rpcJson !== "object") return null;
        var list = rpcJson.generatorMetadata || rpcJson.generator_metadata;
        if (!Array.isArray(list) || list.length === 0) return null;

        for (var i = list.length - 1; i >= 0; i--) {
          var item = list[i];
          if (!item) continue;
          var cm = item.chatModel || item.chat_model;
          if (!cm) continue;
          var csm = cm.chatStartMetadata || cm.chat_start_metadata;
          if (!csm) continue;
          var cwm = csm.contextWindowMetadata || csm.context_window_metadata;
          if (!cwm) continue;

          var maxTok = Number(cwm.maxContextTokens !== undefined ? cwm.maxContextTokens : cwm.max_context_tokens) || 0;
          var estTok = Number(cwm.estimatedTokensUsed !== undefined ? cwm.estimatedTokensUsed : cwm.estimated_tokens_used) || 0;
          var tb = cwm.tokenBreakdown || cwm.token_breakdown || null;
          var breakdown = parseTokenBreakdownGroups(tb);
          if (maxTok > 0 || (breakdown && breakdown.length > 0)) {
            return {
              maxContextTokens: maxTok > 0 ? maxTok : null,
              estimatedTokensUsed: estTok > 0 ? estTok : null,
              breakdown: breakdown,
            };
          }
        }
        return null;
      }

      function makeRpcCacheKey(stats) {
        if (!stats) return "";
        return String(stats.totalSteps || 0) + "|" + String(stats.latestTokens ? stats.latestTokens.promptTotal : -1);
      }

      async function fetchRpcContextMetadata(convId, cacheKey) {
        if (!convId || isDestroyed) return null;
        var existing = rpcMetaCache[convId];
        if (existing && existing.key === cacheKey) {
          return existing.data;
        }
        if (existing && existing.retryAfter && Date.now() < existing.retryAfter) {
          return existing.data || null;
        }
        if (rpcMetaInFlight[convId]) {
          return existing ? existing.data : null;
        }
        var csrf = window.__APP_CONFIG__ && window.__APP_CONFIG__.csrfToken;
        var fetchFn = window.__agCtxBarOrigFetch || window.fetch;
        if (!csrf || typeof fetchFn !== "function") {
          return existing ? existing.data : null;
        }

        rpcMetaInFlight[convId] = true;
        try {
          var resp = await fetchFn("/exa.language_server_pb.LanguageServerService/GetCascadeTrajectoryGeneratorMetadata", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Connect-Protocol-Version": "1",
              "X-Codeium-Csrf-Token": csrf,
            },
            body: JSON.stringify({ cascadeId: convId, includeMessages: false }),
          });
          if (!resp || !resp.ok) {
            rpcMetaCache[convId] = {
              key: existing ? existing.key : "",
              data: existing ? existing.data : null,
              retryAfter: Date.now() + 15000,
            };
            return existing ? existing.data : null;
          }
          var json = await resp.json();
          var parsed = extractContextWindowMetadata(json);
          if (parsed) {
            rpcMetaCache[convId] = {
              key: cacheKey,
              data: parsed,
              retryAfter: 0,
            };
            return parsed;
          }
          rpcMetaCache[convId] = {
            key: cacheKey,
            data: existing ? existing.data : null,
            retryAfter: Date.now() + 15000,
          };
          return existing ? existing.data : null;
        } catch (e) {
          rpcMetaCache[convId] = {
            key: existing ? existing.key : "",
            data: existing ? existing.data : null,
            retryAfter: Date.now() + 15000,
          };
          return existing ? existing.data : null;
        } finally {
          delete rpcMetaInFlight[convId];
        }
      }

      function mergeRpcMetadata(baseStats, rpcMeta) {
        if (!baseStats) return null;
        var merged = Object.assign({}, baseStats);
        merged.maxContextSource = "est";
        merged.breakdownSource = baseStats.breakdown ? "est" : "none";
        if (!rpcMeta) return merged;

        if (rpcMeta.maxContextTokens && rpcMeta.maxContextTokens > 0 && baseStats.hasTokenData && baseStats.latestTokens) {
          var maxTok = rpcMeta.maxContextTokens;
          var promptTok = baseStats.latestTokens.promptTotal || 0;
          merged.compactionTokenEst = maxTok;
          merged.maxContextSource = "rpc";
          merged.fillPercent = Math.round((promptTok / maxTok) * 1000) / 10;

          var quotaWarn = maxTok === 512000 ? 200000 : Math.round(maxTok * 0.391);
          var warnActive = maxTok === 512000 ? 350000 : Math.round(maxTok * 0.684);
          merged.quotaWarnTokens = quotaWarn;
          merged.warnActiveTokens = warnActive;

          var compCount = baseStats.compactions ? baseStats.compactions.length : 0;
          var totalSteps = baseStats.totalSteps || 0;
          if (compCount >= 2 || totalSteps >= 900) {
            merged.statusLevel = "migrate";
          } else if (compCount >= 1 || promptTok >= warnActive) {
            merged.statusLevel = "caution";
          } else if (promptTok >= quotaWarn) {
            merged.statusLevel = "heavy";
          } else {
            merged.statusLevel = "healthy";
          }
        }

        if (rpcMeta.breakdown && rpcMeta.breakdown.length > 0) {
          merged.breakdown = rpcMeta.breakdown;
          merged.breakdownSource = "rpc";
        }
        return merged;
      }

      if (!window.__agCtxBarHistoryWrapped) {
        window.__agCtxBarHistoryWrapped = true;
        var origPushState = history.pushState;
        var origReplaceState = history.replaceState;
        history.pushState = function () {
          var ret = origPushState.apply(this, arguments);
          scheduleRefresh(60);
          return ret;
        };
        history.replaceState = function () {
          var ret = origReplaceState.apply(this, arguments);
          scheduleRefresh(60);
          return ret;
        };
      }

      function formatPctValue(val) {
        var rounded = (Math.round(Number(val || 0) * 10) / 10) || 0;
        return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
      }

      function ensurePanelStyle() {
        if (document.getElementById(STYLE_ID) || !document.head) return;
        var style = document.createElement("style");
        style.id = STYLE_ID;
        style.textContent =
          "#" + STEPS_SCROLL_ID + "{overflow:hidden !important;scrollbar-width:none !important;}" +
          "#" + STEPS_SCROLL_ID + "::-webkit-scrollbar{display:none !important;width:0 !important;height:0 !important;}" +
          "#" + PANEL_ID + " .ag-ctx-step-row:hover{outline:1px solid rgba(255,255,255,0.18);}" +
          "#" + PANEL_ID + " .ag-ctx-sb-track:hover .ag-ctx-sb-thumb," +
          "#" + PANEL_ID + " .ag-ctx-sb-track.dragging .ag-ctx-sb-thumb{width:4px !important;background:rgba(255,255,255,0.5) !important;}" +
          "#" + PANEL_ID + ":not([style*='display: none']):not([style*='display:none']) + #" + QUOTA_HUD_ID + "{margin-top:0 !important;}";
        document.head.appendChild(style);
      }

      function el(tag, cssText, text) {
        var node = document.createElement(tag);
        if (cssText) node.style.cssText = cssText;
        if (text !== undefined && text !== null) node.textContent = String(text);
        return node;
      }

      function createChevronSvg(isDown) {
        var svgNs = "http://www.w3.org/2000/svg";
        var svg = document.createElementNS(svgNs, "svg");
        svg.setAttribute("width", "14");
        svg.setAttribute("height", "14");
        svg.setAttribute("viewBox", "0 0 24 24");
        svg.setAttribute("fill", "none");
        svg.setAttribute("stroke", "#9ca3af");
        svg.setAttribute("stroke-width", "2");
        svg.setAttribute("stroke-linecap", "round");
        svg.setAttribute("stroke-linejoin", "round");
        svg.style.display = "block";
        var poly = document.createElementNS(svgNs, "polyline");
        poly.setAttribute("points", isDown ? "6 9 12 15 18 9" : "9 18 15 12 9 6");
        svg.appendChild(poly);
        return svg;
      }

      function buildCopyText(stats, lang) {
        var t = TEXTS[lang] || TEXTS.en;
        var isJa = lang === "ja";
        var pctStr = formatPctValue(stats.fillPercent);
        var statusLabel = getStatusLabel(stats.statusLevel, t);

        var lines = ["[Antigravity Context]"];
        if (stats.hasTokenData) {
          var curTok = stats.latestTokens ? fmtNum(stats.latestTokens.promptTotal) : "0";
          var maxTok = fmtNum(stats.compactionTokenEst);
          lines.push(
            isJa
              ? "充填率: " + pctStr + "% (" + curTok + " / " + maxTok + " tokens) / 判定: " + statusLabel
              : "Fill: " + pctStr + "% (" + curTok + " / " + maxTok + " tokens) / Status: " + statusLabel
          );
        } else {
          var fbInfo = stats.activeSteps + " steps / " + stats.activeCompactKb + " KB";
          lines.push(
            isJa
              ? "充填率: " + pctStr + "% (フォールバック: " + fbInfo + ") / 判定: " + statusLabel
              : "Fill: " + pctStr + "% (fallback: " + fbInfo + ") / Status: " + statusLabel
          );
        }

        if (stats.latestModel) {
          lines.push((isJa ? "直近モデル: " : "Last model: ") + stats.latestModel);
        }

        if (stats.cacheStats) {
          lines.push(
            isJa
              ? "キャッシュ率: 最新 " + formatPctValue(stats.cacheStats.latestRate) + "% / 累計 " + formatPctValue(stats.cacheStats.cumulativeRate) + "%"
              : "Cache hit: latest " + formatPctValue(stats.cacheStats.latestRate) + "% / cumulative " + formatPctValue(stats.cacheStats.cumulativeRate) + "%"
          );
        }

        if (stats.breakdown && stats.breakdown.length > 0) {
          var bdLabels = {
            sys: t.catSys,
            custom: t.catCustom,
            tools: t.catTools,
            chat: t.catChat,
            baseline: t.catBaseline,
            tool: t.catTool,
            user: t.catUser,
            model: t.catModel,
            compaction: t.catCompaction,
          };
          var bdParts = [];
          for (var bci = 0; bci < stats.breakdown.length; bci++) {
            var bciItem = stats.breakdown[bci];
            if (!bciItem || bciItem.tokens <= 0) continue;
            bdParts.push((bdLabels[bciItem.key] || bciItem.key) + " " + fmtNum(bciItem.tokens));
          }
          if (bdParts.length > 0) {
            var bdTag = stats.breakdownSource === "rpc"
              ? (isJa ? "内訳(実測): " : "Breakdown (actual): ")
              : (isJa ? "内訳(概算): " : "Breakdown (est): ");
            lines.push(bdTag + bdParts.join(" / "));
          }
        }

        var compCount = stats.compactions ? stats.compactions.length : 0;
        lines.push(
          isJa
            ? "自動圧縮: " + compCount + "回 / ステップ: " + stats.totalSteps + " (ユーザー " + stats.userTurns + " / 応答 " + stats.modelTurns + ")"
            : "Compactions: " + compCount + " / Steps: " + stats.totalSteps + " (User " + stats.userTurns + " / Model " + stats.modelTurns + ")"
        );
        lines.push((isJa ? "会話ID: " : "Conversation ID: ") + stats.conversationId);

        if (compCount > 0) {
          var histItems = [];
          var startIdx = Math.max(0, compCount - 5);
          for (var i = startIdx; i < compCount; i++) {
            var c = stats.compactions[i];
            var parts = [];
            if (c.prevPromptTokens !== null) {
              parts.push((isJa ? "直前 " : "prev ") + fmtNum(c.prevPromptTokens) + " tok");
            }
            if (c.prevModel) {
              parts.push(formatShortModel(c.prevModel));
            }
            histItems.push("#" + (i + 1) + " step " + c.stepIndex + (parts.length ? " (" + parts.join(", ") + ")" : ""));
          }
          lines.push((isJa ? "圧縮履歴: " : "Compactions: ") + histItems.join(" / "));
        }

        return lines.join("\\n");
      }

      async function copyTextToClipboard(text) {
        try {
          var bridge = window.__agContextBarBridge;
          if (bridge && typeof bridge.copyText === "function") {
            var ipcOk = await bridge.copyText(text);
            if (ipcOk) return true;
          }
        } catch (e) {}
        try {
          if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
            await navigator.clipboard.writeText(text);
            return true;
          }
        } catch (e) {}
        var ta = null;
        try {
          ta = document.createElement("textarea");
          ta.value = text;
          ta.setAttribute("readonly", "");
          ta.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0;";
          document.body.appendChild(ta);
          ta.focus();
          ta.select();
          var ok = document.execCommand("copy");
          return !!ok;
        } catch (e) {
          return false;
        } finally {
          if (ta && ta.parentElement) ta.parentElement.removeChild(ta);
        }
      }

      function resolveVerticalPlacement(btn) {
        if (!btn || !btn.parentElement) return null;
        var target = btn;
        var container = btn.parentElement;
        var depth = 0;
        while (container && container.parentElement && depth < 5) {
          var cs = window.getComputedStyle(container);
          var isHorizontalFlex =
            (cs.display === "flex" || cs.display === "inline-flex") &&
            (cs.flexDirection === "row" || cs.flexDirection === "row-reverse");
          if (isHorizontalFlex) {
            target = container;
            container = container.parentElement;
            depth++;
          } else {
            break;
          }
        }
        return container ? { container: container, anchor: target } : null;
      }

      function findSidebarPlacement() {
        var quotaHud = document.getElementById(QUOTA_HUD_ID);
        if (quotaHud && quotaHud.parentElement) {
          return { container: quotaHud.parentElement, anchor: quotaHud };
        }
        var directBtn = document.querySelector('[data-testid="settings-button"]');
        if (directBtn && directBtn.parentElement) {
          return resolveVerticalPlacement(directBtn);
        }
        var buttons = document.querySelectorAll("button");
        for (var i = 0; i < buttons.length; i++) {
          var btn = buttons[i];
          var txt = (btn.textContent || "").trim();
          if (txt.indexOf("設定") !== -1 || txt.indexOf("Settings") !== -1) {
            if (btn.parentElement) {
              var rect = btn.getBoundingClientRect();
              if (rect.width > 20 && rect.left < 320 && rect.bottom > window.innerHeight - 160) {
                return resolveVerticalPlacement(btn);
              }
            }
          }
        }
        return null;
      }

      function togglePanelCollapse() {
        isPanelCollapsed = !isPanelCollapsed;
        try {
          localStorage.setItem(STORAGE_KEY_COLLAPSED, isPanelCollapsed ? "true" : "false");
        } catch (e) {}
        lastPanelSig = "";
        renderSidebarPanel();
      }

      function renderSidebarPanel() {
        if (isDestroyed) return;
        var existing = document.getElementById(PANEL_ID);
        var placement = findSidebarPlacement();

        if (!currentConvId || !lastStats || !placement) {
          lastPanelSig = "";
          if (existing) {
            existing.style.display = "none";
          }
          return;
        }

        ensurePanelStyle();

        var panel = existing;
        if (!panel) {
          panel = document.createElement("div");
          panel.id = PANEL_ID;
          panel.setAttribute("data-agy-no-i18n", "true");
          placement.container.insertBefore(panel, placement.anchor);
        } else if (panel.parentElement !== placement.container || panel.nextSibling !== placement.anchor) {
          placement.container.insertBefore(panel, placement.anchor);
        }

        var lang = getLocale();
        var t = TEXTS[lang] || TEXTS.en;
        var stats = lastStats;
        var statusColor = COLORS[stats.statusLevel] || COLORS.healthy;
        var statusLabel = getStatusLabel(stats.statusLevel, t);
        var pctStr = formatPctValue(stats.fillPercent);
        var copyBtnLabel = Date.now() < copyFeedbackUntil && copyFeedbackText ? copyFeedbackText : t.copy;
        var elapsed = stats.cacheStats ? getElapsedInfo(stats.cacheStats.lastModelAt, t) : { text: "", minutes: -1, isStale: false };
        var topRecentStep = stats.recentSteps && stats.recentSteps.length > 0 ? stats.recentSteps[0].stepIndex : -1;

        var panelSig = [
          lang,
          stats.conversationId,
          pctStr,
          stats.statusLevel,
          stats.totalSteps,
          stats.latestTokens ? stats.latestTokens.promptTotal : -1,
          stats.compactionTokenEst || 0,
          stats.breakdownSource || "",
          (stats.compactions || []).length,
          stats.cacheStats ? stats.cacheStats.latestRate : -1,
          stats.latestModel || "",
          elapsed.minutes,
          topRecentStep,
          isPanelCollapsed ? 1 : 0,
          copyBtnLabel,
        ].join("|");

        if (panel.style.display !== "none" && panelSig === lastPanelSig) {
          return;
        }
        lastPanelSig = panelSig;

        var prevScrollEl = document.getElementById(STEPS_SCROLL_ID);
        var prevScrollTop = prevScrollEl ? prevScrollEl.scrollTop : 0;
        var maxEst = stats.compactionTokenEst || 512000;
        var barWidth = Math.max(0, Math.min(100, stats.fillPercent));

        if (isPanelCollapsed) {
          var cpsC = stats.compactions || [];
          var compCountC = cpsC.length;
          var modelShortC = formatShortModel(stats.latestModel);
          var recentC = stats.recentSteps || [];
          var latestTurnSteps = [];
          if (recentC.length > 0) {
            var latestTurnNo = recentC[0].turnNumber;
            for (var ti = 0; ti < recentC.length; ti++) {
              if (recentC[ti].turnNumber === latestTurnNo) {
                latestTurnSteps.push(recentC[ti]);
              } else {
                break;
              }
            }
            latestTurnSteps.reverse();
          }

          var firstCacheRate = latestTurnSteps.length > 0 ? latestTurnSteps[0].cacheRate : null;
          var turnCacheRate = null;
          if (latestTurnSteps.length > 0) {
            var turnPromptSum = 0;
            var turnCacheSum = 0;
            for (var tj = 0; tj < latestTurnSteps.length; tj++) {
              var tItem = latestTurnSteps[tj];
              var tPrompt = Number(tItem.promptTotal) || 0;
              var tCacheRead = typeof tItem.cacheRead === "number"
                ? tItem.cacheRead
                : tPrompt * ((Number(tItem.cacheRate) || 0) / 100);
              turnPromptSum += tPrompt;
              turnCacheSum += tCacheRead;
            }
            if (turnPromptSum > 0) {
              turnCacheRate = Math.round((turnCacheSum / turnPromptSum) * 1000) / 10;
            }
          }

          var tipLines = [t.panelExpandTip];
          var tipDetails = [];
          if (stats.hasTokenData && stats.latestTokens) {
            tipDetails.push(fmtNum(stats.latestTokens.promptTotal) + " / " + fmtNum(maxEst) + " tokens");
          }
          if (stats.cacheStats) {
            if (latestTurnSteps.length > 1 && firstCacheRate !== null && turnCacheRate !== null) {
              tipDetails.push(
                t.cacheTipMulti(
                  formatPctValue(firstCacheRate),
                  formatPctValue(turnCacheRate),
                  formatPctValue(stats.cacheStats.cumulativeRate),
                  latestTurnSteps.length
                )
              );
            } else {
              tipDetails.push(
                t.cacheTipSingle(
                  formatPctValue(stats.cacheStats.latestRate),
                  formatPctValue(stats.cacheStats.cumulativeRate)
                )
              );
            }
          }
          if (compCountC > 0) {
            tipDetails.push(t.compactionLabel + compCountC + t.compactionUnit);
          }
          if (modelShortC) {
            tipDetails.push(modelShortC);
          }
          if (tipDetails.length > 0) {
            tipLines.push(tipDetails.join(" · "));
          }

          panel.style.cssText =
            "width:100%;box-sizing:border-box;padding:6px 8px;margin-top:-4px;margin-bottom:2px;" +
            "background:transparent;border:none;border-radius:6px;" +
            "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;" +
            "color:#e5e7eb;user-select:text;cursor:pointer;box-shadow:none;transition:background-color 0.15s;";
          panel.title = tipLines.join("\\n");
          panel.onmouseenter = function () {
            panel.style.backgroundColor = "rgba(255,255,255,0.08)";
          };
          panel.onmouseleave = function () {
            panel.style.backgroundColor = "transparent";
          };
          panel.onclick = function (e) {
            e.stopPropagation();
            togglePanelCollapse();
          };

          var cRow = el("div", "display:flex;justify-content:space-between;align-items:center;gap:6px;");
          var cLeft = el("div", "display:flex;align-items:center;gap:5px;min-width:0;font-size:12px;color:#d1d5db;");
          cLeft.appendChild(el("span", "white-space:nowrap;", t.panelTitle));
          if (compCountC > 0) {
            var compBadgeColor = compCountC >= 2 ? "#f87171" : "#fb923c";
            var compBadgeBorder = compCountC >= 2 ? "rgba(248,113,113,0.5)" : "rgba(249,115,22,0.5)";
            var compBadgeBg = compCountC >= 2 ? "rgba(248,113,113,0.12)" : "rgba(249,115,22,0.12)";
            cLeft.appendChild(
              el(
                "span",
                "font-size:9.5px;font-weight:600;padding:0 4px;border-radius:999px;line-height:14px;" +
                  "white-space:nowrap;font-variant-numeric:tabular-nums;" +
                  "color:" + compBadgeColor + ";border:1px solid " + compBadgeBorder + ";background:" + compBadgeBg + ";",
                t.compactionShortBadge(compCountC)
              )
            );
          }

          var cRight = el("div", "display:flex;align-items:center;gap:4px;flex-shrink:0;");
          cRight.appendChild(el("span", "font-size:12px;font-weight:600;color:#ffffff;font-variant-numeric:tabular-nums;", pctStr + "%"));
          if (elapsed.compactText) {
            cRight.appendChild(
              el(
                "span",
                "font-size:10px;font-variant-numeric:tabular-nums;white-space:nowrap;" +
                  (elapsed.isStale ? "color:#facc15;font-weight:600;" : "color:#9ca3af;"),
                elapsed.compactText
              )
            );
          }
          var cChev = el("span", "display:flex;align-items:center;");
          cChev.appendChild(createChevronSvg(false));
          cRight.appendChild(cChev);
          cRow.appendChild(cLeft);
          cRow.appendChild(cRight);

          var cTrack = el(
            "div",
            "position:relative;width:100%;height:4px;background:rgba(255,255,255,0.1);border-radius:2px;margin-top:2px;overflow:visible;"
          );
          cTrack.appendChild(
            el(
              "div",
              "height:100%;border-radius:2px;width:" + barWidth + "%;background:" + statusColor + ";transition:width 0.2s ease,background-color 0.2s ease;"
            )
          );
          if (stats.hasTokenData && maxEst > 0) {
            var cQuotaTok = stats.quotaWarnTokens || 200000;
            var cWarnTok = stats.warnActiveTokens || 350000;
            var cQPct = (cQuotaTok / maxEst) * 100;
            var cWPct = (cWarnTok / maxEst) * 100;
            cTrack.appendChild(
              el(
                "div",
                "position:absolute;top:-1px;bottom:-1px;width:1px;left:" + cQPct.toFixed(2) + "%;" +
                  "background:rgba(255,255,255,0.45);box-shadow:0 0 2px rgba(0,0,0,0.9);pointer-events:none;z-index:2;"
              )
            );
            cTrack.appendChild(
              el(
                "div",
                "position:absolute;top:-1px;bottom:-1px;width:1px;left:" + cWPct.toFixed(2) + "%;" +
                  "background:rgba(255,255,255,0.45);box-shadow:0 0 2px rgba(0,0,0,0.9);pointer-events:none;z-index:2;"
              )
            );
          }

          if (latestTurnSteps.length > 0) {
            var cCacheDots = el(
              "div",
              "display:flex;align-items:center;gap:2px;margin-top:2px;margin-left:0.5px;flex-wrap:nowrap;overflow:hidden;"
            );
            for (var dk = 0; dk < latestTurnSteps.length; dk++) {
              var dSt = latestTurnSteps[dk];
              var dColor = getCacheRateColor(dSt.cacheRate);
              var dModelShort = formatShortModel(dSt.model);
              var dDot = el(
                "span",
                "width:3px;height:3px;border-radius:50%;flex-shrink:0;opacity:0.9;background:" + dColor + ";"
              );
              dDot.title = t.cacheDotTip(
                dk === 0,
                dSt.stepIndex,
                dModelShort,
                formatPctValue(dSt.cacheRate),
                fmtCompactTok(dSt.promptTotal)
              );
              cCacheDots.appendChild(dDot);
            }
            panel.replaceChildren(cRow, cTrack, cCacheDots);
          } else {
            panel.replaceChildren(cRow, cTrack);
          }
          return;
        }

        panel.style.cssText =
          "width:100%;box-sizing:border-box;padding:8px 9px;margin-top:-12px;margin-bottom:6px;" +
          "background:#141414;border:1px solid rgba(255,255,255,0.08);border-radius:8px;" +
          "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;" +
          "color:#e5e7eb;user-select:text;cursor:default;box-shadow:0 2px 6px rgba(0,0,0,0.3);" +
          "transition:border-color 0.15s;";
        panel.title = "";
        panel.onmouseenter = function () {
          panel.style.borderColor = "rgba(255,255,255,0.2)";
        };
        panel.onmouseleave = function () {
          panel.style.borderColor = "rgba(255,255,255,0.08)";
        };
        panel.onclick = null;

        var children = [];

        // 1. Header row (status badge + fill% + copy + collapse)
        var header = el("div", "display:flex;align-items:center;justify-content:space-between;gap:4px;");
        var hLeft = el("div", "display:flex;align-items:center;gap:5px;min-width:0;");
        var badge = el(
          "span",
          "font-size:10px;font-weight:600;padding:1px 5px;border-radius:999px;" +
            "border:1px solid " + statusColor + ";color:" + statusColor + ";background:rgba(255,255,255,0.05);" +
            "line-height:14px;white-space:nowrap;",
          statusLabel
        );
        var pctHead = el("span", "font-size:13px;font-weight:700;color:#ffffff;font-variant-numeric:tabular-nums;line-height:16px;", pctStr + "%");
        hLeft.appendChild(badge);
        hLeft.appendChild(pctHead);

        var hActions = el("div", "display:flex;align-items:center;gap:2px;flex-shrink:0;");
        var copyBtn = el(
          "button",
          "background:transparent;border:1px solid rgba(255,255,255,0.14);border-radius:4px;" +
            "color:#d1d5db;font:inherit;font-size:10px;padding:1px 6px;line-height:15px;cursor:pointer;",
          copyBtnLabel
        );
        copyBtn.type = "button";
        copyBtn.onmouseenter = function () {
          copyBtn.style.backgroundColor = "rgba(255,255,255,0.1)";
          copyBtn.style.color = "#ffffff";
        };
        copyBtn.onmouseleave = function () {
          copyBtn.style.backgroundColor = "transparent";
          copyBtn.style.color = "#d1d5db";
        };
        copyBtn.onclick = function (e) {
          e.stopPropagation();
          var copyText = buildCopyText(stats, lang);
          copyTextToClipboard(copyText).then(function (ok) {
            if (isDestroyed) return;
            copyFeedbackText = ok ? t.copied : t.copyFailed;
            copyFeedbackUntil = Date.now() + 1500;
            copyBtn.textContent = copyFeedbackText;
            lastPanelSig = "";
            clearTimeout(copyResetTimer);
            copyResetTimer = setTimeout(function () {
              if (!isDestroyed && copyBtn.isConnected && Date.now() >= copyFeedbackUntil) {
                copyBtn.textContent = t.copy;
                lastPanelSig = "";
              }
            }, 1550);
          });
        };

        var collapseBtn = el(
          "button",
          "background:transparent;border:none;padding:2px;border-radius:4px;cursor:pointer;display:flex;align-items:center;justify-content:center;"
        );
        collapseBtn.type = "button";
        collapseBtn.title = t.panelCollapseTip;
        collapseBtn.appendChild(createChevronSvg(true));
        collapseBtn.onmouseenter = function () {
          collapseBtn.style.backgroundColor = "rgba(255,255,255,0.1)";
        };
        collapseBtn.onmouseleave = function () {
          collapseBtn.style.backgroundColor = "transparent";
        };
        collapseBtn.onclick = function (e) {
          e.stopPropagation();
          togglePanelCollapse();
        };

        hActions.appendChild(copyBtn);
        hActions.appendChild(collapseBtn);
        header.appendChild(hLeft);
        header.appendChild(hActions);
        children.push(header);

        // 2. Progress bar with 200k / 350k ticks
        var track = el(
          "div",
          "position:relative;width:100%;height:6px;background:rgba(255,255,255,0.1);border-radius:3px;margin-top:4px;overflow:visible;"
        );
        track.appendChild(
          el(
            "div",
            "height:100%;border-radius:3px;width:" + barWidth + "%;background:" + statusColor + ";transition:width 0.2s ease,background-color 0.2s ease;"
          )
        );
        if (stats.hasTokenData && maxEst > 0) {
          var quotaTok = stats.quotaWarnTokens || 200000;
          var warnTok = stats.warnActiveTokens || 350000;
          var qPct = (quotaTok / maxEst) * 100;
          var wPct = (warnTok / maxEst) * 100;
          var qTick = el(
            "div",
            "position:absolute;top:-1.5px;bottom:-1.5px;width:1px;left:" + qPct.toFixed(2) + "%;" +
              "background:rgba(255,255,255,0.45);box-shadow:0 0 2px rgba(0,0,0,0.9);cursor:help;z-index:2;"
          );
          qTick.title = t.tickQuotaWarn(fmtNum(quotaTok), qPct.toFixed(1));
          var wTick = el(
            "div",
            "position:absolute;top:-1.5px;bottom:-1.5px;width:1px;left:" + wPct.toFixed(2) + "%;" +
              "background:rgba(255,255,255,0.45);box-shadow:0 0 2px rgba(0,0,0,0.9);cursor:help;z-index:2;"
          );
          wTick.title = t.tickCompactionWarn(fmtNum(warnTok), wPct.toFixed(1));
          track.appendChild(qTick);
          track.appendChild(wTick);
        }
        children.push(track);

        // 3. Cache efficiency row (1 line)
        if (stats.cacheStats) {
          var cacheRow = el(
            "div",
            "display:flex;align-items:baseline;justify-content:space-between;gap:4px;margin-top:2px;font-size:10.5px;font-variant-numeric:tabular-nums;white-space:nowrap;"
          );
          var cLeft = el("div", "display:flex;align-items:baseline;gap:4px;min-width:0;");
          cLeft.appendChild(el("span", "color:#9ca3af;", t.cacheShort));
          cLeft.appendChild(
            el(
              "span",
              "font-weight:700;color:" + getCacheRateColor(stats.cacheStats.latestRate) + ";",
              formatPctValue(stats.cacheStats.latestRate) + "%"
            )
          );
          cLeft.appendChild(el("span", "color:#9ca3af;font-size:10px;", t.cacheCumShort(formatPctValue(stats.cacheStats.cumulativeRate))));
          cacheRow.appendChild(cLeft);
          if (elapsed.text) {
            cacheRow.appendChild(
              el(
                "span",
                "font-size:10px;flex-shrink:0;" + (elapsed.isStale ? "color:#facc15;font-weight:600;" : "color:#9ca3af;"),
                elapsed.text
              )
            );
          }
          children.push(cacheRow);
        } else if (!stats.hasTokenData) {
          children.push(el("div", "margin-top:2px;font-size:10px;color:#9ca3af;", t.noTokenDataShort));
        }

        // 4. Context breakdown (4px bar only + hover tooltip)
        if (stats.breakdown && stats.breakdown.length > 0) {
          var catLabels = {
            sys: t.catSys,
            custom: t.catCustom,
            tools: t.catTools,
            chat: t.catChat,
            baseline: t.catBaseline,
            tool: t.catTool,
            user: t.catUser,
            model: t.catModel,
            compaction: t.catCompaction,
          };
          var bdWrap = el("div", "margin-top:2px;");
          var bdBar = el(
            "div",
            "display:flex;width:100%;height:4px;border-radius:2px;overflow:hidden;background:rgba(255,255,255,0.08);gap:1px;"
          );
          for (var bi = 0; bi < stats.breakdown.length; bi++) {
            var bItem = stats.breakdown[bi];
            if (!bItem || bItem.pct <= 0) continue;
            var segColor = BREAKDOWN_COLORS[bItem.key] || "#64748b";
            var seg = el("div", "height:100%;width:" + Math.max(1, bItem.pct) + "%;background:" + segColor + ";cursor:help;");
            seg.title =
              (catLabels[bItem.key] || bItem.key) +
              " " + formatPctValue(bItem.pct) + "% (" + fmtNum(bItem.tokens) + " tokens)" +
              (bItem.detail ? " [" + bItem.detail + "]" : "");
            bdBar.appendChild(seg);
          }
          bdWrap.appendChild(bdBar);
          children.push(bdWrap);
        }

        // 5. Conditional compaction history (only when count > 0)
        var cps = stats.compactions || [];
        if (cps.length > 0) {
          var cpBox = el(
            "div",
            "margin-top:6px;padding:4px 6px;background:rgba(249,115,22,0.1);border:1px solid rgba(249,115,22,0.25);" +
              "border-radius:5px;font-size:10px;color:#fed7aa;line-height:1.35;"
          );
          cpBox.appendChild(el("div", "font-weight:600;color:#fb923c;margin-bottom:1px;", t.compactionBadge(cps.length)));
          var cpStart = Math.max(0, cps.length - 3);
          for (var ci = cpStart; ci < cps.length; ci++) {
            var cp = cps[ci];
            var prevStr = cp.prevPromptTokens !== null ? fmtCompactTok(cp.prevPromptTokens) : "";
            cpBox.appendChild(el("div", "font-variant-numeric:tabular-nums;", t.compactionRow(cp.stepIndex, cp.deltaSteps, prevStr)));
          }
          children.push(cpBox);
        }

        // 6. Recent steps (line-height: 11px, bottom 2px 2-color bar, right-end % ON)
        var recSection = el("div", "margin-top:4px;");
        var recHeader = el("div", "display:flex;align-items:center;justify-content:space-between;margin-bottom:2px;font-size:10.5px;");
        recHeader.appendChild(el("span", "font-weight:600;color:#e5e7eb;", t.recentTitle));
        recHeader.appendChild(el("span", "font-size:10px;color:#9ca3af;font-variant-numeric:tabular-nums;", stats.totalSteps + t.stepsUnit));
        recSection.appendChild(recHeader);

        var stepsWrap = el("div", "position:relative;");
        var scrollBox = el(
          "div",
          "max-height:220px;overflow:hidden;padding-right:7px;"
        );
        scrollBox.id = STEPS_SCROLL_ID;

        var sbTrack = el(
          "div",
          "position:absolute;top:0;right:0;bottom:0;width:6px;display:none;z-index:3;cursor:pointer;"
        );
        sbTrack.className = "ag-ctx-sb-track";
        var sbThumb = el(
          "div",
          "position:absolute;right:1px;top:0;width:2px;height:20px;border-radius:999px;" +
            "background:rgba(255,255,255,0.28);transition:width 0.12s ease,background-color 0.12s ease;"
        );
        sbThumb.className = "ag-ctx-sb-thumb";
        sbTrack.appendChild(sbThumb);

        function syncScrollbar() {
          if (isDestroyed || !scrollBox.isConnected) return;
          var ch = scrollBox.clientHeight;
          var sh = scrollBox.scrollHeight;
          if (sh <= ch + 1 || ch <= 0) {
            sbTrack.style.display = "none";
            return;
          }
          sbTrack.style.display = "block";
          var thumbH = Math.max(18, Math.round((ch / sh) * ch));
          var maxTop = Math.max(1, ch - thumbH);
          var maxScroll = Math.max(1, sh - ch);
          var thumbTop = Math.max(0, Math.min(maxTop, Math.round((scrollBox.scrollTop / maxScroll) * maxTop)));
          sbThumb.style.height = thumbH + "px";
          sbThumb.style.top = thumbTop + "px";
        }

        scrollBox.addEventListener("scroll", syncScrollbar, { passive: true });
        stepsWrap.addEventListener(
          "wheel",
          function (e) {
            var ch = scrollBox.clientHeight;
            var sh = scrollBox.scrollHeight;
            var maxScroll = sh - ch;
            if (maxScroll <= 0) return;
            var dy = e.deltaMode === 1 ? e.deltaY * 16 : (e.deltaMode === 2 ? e.deltaY * ch : e.deltaY);
            var nextTop = Math.max(0, Math.min(maxScroll, scrollBox.scrollTop + dy));
            if (nextTop !== scrollBox.scrollTop || (dy < 0 && scrollBox.scrollTop > 0) || (dy > 0 && scrollBox.scrollTop < maxScroll)) {
              scrollBox.scrollTop = nextTop;
              syncScrollbar();
              e.preventDefault();
              e.stopPropagation();
            }
          },
          { passive: false }
        );
        sbTrack.addEventListener("pointerdown", function (e) {
          e.preventDefault();
          e.stopPropagation();
          var ch = scrollBox.clientHeight;
          var sh = scrollBox.scrollHeight;
          var maxScroll = sh - ch;
          if (maxScroll <= 0 || ch <= 0) return;

          var rect = sbTrack.getBoundingClientRect();
          var thumbH = sbThumb.offsetHeight || Math.max(18, Math.round((ch / sh) * ch));
          var maxTop = Math.max(1, ch - thumbH);
          if (e.target !== sbThumb) {
            var clickTop = Math.max(0, Math.min(maxTop, e.clientY - rect.top - thumbH / 2));
            scrollBox.scrollTop = (clickTop / maxTop) * maxScroll;
            syncScrollbar();
          }

          var startY = e.clientY;
          var startScroll = scrollBox.scrollTop;
          sbTrack.classList.add("dragging");

          function onMove(ev) {
            var dy = ev.clientY - startY;
            scrollBox.scrollTop = Math.max(0, Math.min(maxScroll, startScroll + (dy / maxTop) * maxScroll));
            syncScrollbar();
          }

          function onUp() {
            sbTrack.classList.remove("dragging");
            document.removeEventListener("pointermove", onMove, true);
            document.removeEventListener("pointerup", onUp, true);
            document.removeEventListener("pointercancel", onUp, true);
          }

          document.addEventListener("pointermove", onMove, true);
          document.addEventListener("pointerup", onUp, true);
          document.addEventListener("pointercancel", onUp, true);
        });

        var recSteps = stats.recentSteps || [];
        for (var si = 0; si < recSteps.length; si++) {
          var rs = recSteps[si];
          var tNo = rs.turnNumber !== undefined && rs.turnNumber !== null ? rs.turnNumber : 0;

          var isSpike = rs.deltaPrompt !== null && rs.deltaPrompt >= 15000;
          var stepModelShort = rs.model ? formatShortModel(rs.model) : "";
          var totalRatio = maxEst > 0 ? Math.max(0, Math.min(1, rs.promptTotal / maxEst)) : 0;
          var cacheFrac = Math.max(0, Math.min(1, rs.cacheRate / 100));
          var cacheWidthPct = totalRatio * cacheFrac * 100;
          var inputWidthPct = totalRatio * (1 - cacheFrac) * 100;

          var row = el(
            "div",
            "position:relative;overflow:hidden;display:flex;align-items:center;gap:4px;padding:1.5px 4px;margin-bottom:1px;" +
              "border-radius:3px;font-size:10.5px;line-height:11px;font-variant-numeric:tabular-nums;background:rgba(255,255,255,0.02);"
          );
          row.className = "ag-ctx-step-row";
          row.title = t.stepTooltip(
            rs.stepIndex,
            stepModelShort,
            fmtNum(rs.promptTotal),
            fmtSignedDelta(rs.deltaPrompt),
            formatPctValue(rs.cacheRate),
            fmtNum(rs.output),
            formatClockHms(rs.createdAt),
            formatGapCompact(rs.prevStepGapMs, false)
          );

          var bgWrap = el("div", "position:absolute;left:0;right:0;bottom:0;height:2px;display:flex;pointer-events:none;z-index:0;");
          if (cacheWidthPct > 0.05) {
            bgWrap.appendChild(el("div", "height:100%;width:" + cacheWidthPct.toFixed(2) + "%;background:rgba(74,222,128,0.45);"));
          }
          if (inputWidthPct > 0.05) {
            bgWrap.appendChild(el("div", "height:100%;width:" + inputWidthPct.toFixed(2) + "%;background:rgba(249,115,22,0.85);"));
          }
          row.appendChild(bgWrap);

          row.appendChild(el("span", "position:relative;z-index:1;color:#9ca3af;width:28px;flex-shrink:0;", "#" + rs.stepIndex));
          row.appendChild(
            el(
              "span",
              "position:relative;z-index:1;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#e5e7eb;",
              stepModelShort
            )
          );
          row.appendChild(
            el(
              "span",
              "position:relative;z-index:1;flex-shrink:0;text-align:right;" +
                (isSpike ? "color:#facc15;font-weight:600;" : "color:#f3f4f6;"),
              fmtCompactTok(rs.promptTotal)
            )
          );
          row.appendChild(
            el(
              "span",
              "position:relative;z-index:1;width:28px;flex-shrink:0;text-align:right;font-weight:600;color:" + getCacheRateColor(rs.cacheRate) + ";",
              Math.round(rs.cacheRate) + "%"
            )
          );
          scrollBox.appendChild(row);

          var nextRs = recSteps[si + 1];
          var nextTNo = nextRs ? (nextRs.turnNumber !== undefined && nextRs.turnNumber !== null ? nextRs.turnNumber : 0) : null;
          if (!nextRs || nextTNo !== tNo) {
            var turnCss =
              "display:flex;align-items:baseline;justify-content:space-between;gap:4px;" +
              "font-size:9.5px;line-height:11px;color:#6b7280;font-weight:600;letter-spacing:0.02em;" +
              (nextRs ? "margin-bottom:2px;" : "");
            var turnHeader = el("div", turnCss);
            turnHeader.appendChild(
              el(
                "span",
                "min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;",
                t.turnHeaderShort(tNo, rs.turnTotalSteps || 1)
              )
            );
            var turnClock = formatClockHm(rs.turnStartAt || rs.createdAt);
            var turnGapStale = formatGapCompact(rs.turnGapMs, true);
            if (turnClock || turnGapStale) {
              var turnRight = el(
                "span",
                "display:inline-flex;align-items:baseline;gap:4px;flex-shrink:0;font-variant-numeric:tabular-nums;white-space:nowrap;font-weight:500;"
              );
              if (turnClock) {
                turnRight.appendChild(el("span", "color:#6b7280;", turnClock));
              }
              if (turnGapStale) {
                turnRight.appendChild(el("span", "color:#facc15;font-weight:600;", "(" + turnGapStale + ")"));
              }
              turnHeader.appendChild(turnRight);
            }
            scrollBox.appendChild(turnHeader);
          }
        }

        stepsWrap.appendChild(scrollBox);
        stepsWrap.appendChild(sbTrack);
        recSection.appendChild(stepsWrap);
        children.push(recSection);

        panel.replaceChildren.apply(panel, children);
        if (prevScrollTop > 0) {
          scrollBox.scrollTop = prevScrollTop;
        }
        window.requestAnimationFrame(syncScrollbar);
      }

      function cleanupLegacyLayout() {
        if (document.body) {
          document.body.classList.remove("ag-ctx-bar-visible");
        }
        var legacyBar = document.getElementById(BAR_ID);
        if (legacyBar) legacyBar.remove();
        var legacyStyle = document.getElementById("ag-context-bar-style");
        if (legacyStyle) legacyStyle.remove();
        var legacyPop = document.getElementById("ag-context-bar-popover");
        if (legacyPop) legacyPop.remove();
      }

      async function refresh(forceRender) {
        if (isDestroyed || inFlight) return;
        inFlight = true;
        try {
          var detectedId = detectConversationId();
          if (detectedId !== currentConvId) {
            currentConvId = detectedId;
            lastStats = null;
            lastPanelSig = "";
            renderSidebarPanel();
          }

          if (!currentConvId) return;

          var bridge = window.__agContextBarBridge;
          if (!bridge || typeof bridge.getStats !== "function") return;

          var nextStats = await bridge.getStats(currentConvId);
          if (isDestroyed || detectConversationId() !== currentConvId) return;

          var convIdSnap = currentConvId;
          var rpcKey = makeRpcCacheKey(nextStats);
          var cachedRpc = rpcMetaCache[convIdSnap] ? rpcMetaCache[convIdSnap].data : null;
          lastStats = mergeRpcMetadata(nextStats, cachedRpc);
          if (forceRender) {
            lastPanelSig = "";
          }
          renderSidebarPanel();

          if (nextStats && (!rpcMetaCache[convIdSnap] || rpcMetaCache[convIdSnap].key !== rpcKey)) {
            fetchRpcContextMetadata(convIdSnap, rpcKey).then(function (rpcMeta) {
              if (isDestroyed || currentConvId !== convIdSnap || !rpcMeta) return;
              lastStats = mergeRpcMetadata(nextStats, rpcMeta);
              renderSidebarPanel();
            });
          }
        } catch (e) {
        } finally {
          inFlight = false;
        }
      }

      function onPopState() {
        scheduleRefresh(50);
      }

      function isOwnNode(node) {
        if (!node || node.nodeType !== 1) return false;
        return node.id === PANEL_ID || node.id === STYLE_ID;
      }

      function isOwnMutation(mutations) {
        if (!mutations || mutations.length === 0) return false;
        var panel = document.getElementById(PANEL_ID);
        for (var i = 0; i < mutations.length; i++) {
          var m = mutations[i];
          var target = m.target;
          if (panel && (target === panel || panel.contains(target))) continue;
          if (target === document.body || target === document.head) {
            var onlySelfNodes = true;
            for (var a = 0; a < m.addedNodes.length; a++) {
              if (!isOwnNode(m.addedNodes[a])) {
                onlySelfNodes = false;
                break;
              }
            }
            if (onlySelfNodes) {
              for (var r = 0; r < m.removedNodes.length; r++) {
                if (!isOwnNode(m.removedNodes[r])) {
                  onlySelfNodes = false;
                  break;
                }
              }
            }
            if (onlySelfNodes) continue;
          }
          return false;
        }
        return true;
      }

      var observer = new MutationObserver(function (mutations) {
        if (isDestroyed || mountRaf || isOwnMutation(mutations)) return;
        mountRaf = window.requestAnimationFrame(function () {
          mountRaf = 0;
          var detected = detectConversationId();
          if (detected !== currentConvId) {
            scheduleRefresh(50);
          } else {
            renderSidebarPanel();
          }
        });
      });

      function start() {
        if (isDestroyed) return;
        cleanupLegacyLayout();
        if (document.body) {
          observer.observe(document.body, { childList: true, subtree: true });
        }
        window.addEventListener("popstate", onPopState);
        renderSidebarPanel();
        refresh(true);
      }

      if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", start);
      } else {
        start();
      }

      var pollTimer = setInterval(function () {
        refresh(false);
      }, 2000);

      window.__AG_CONTEXT_BAR_CLEANUP__ = function () {
        isDestroyed = true;
        observer.disconnect();
        clearInterval(pollTimer);
        clearTimeout(refreshTimer);
        clearTimeout(copyResetTimer);
        if (mountRaf) window.cancelAnimationFrame(mountRaf);
        window.removeEventListener("popstate", onPopState);
        cleanupLegacyLayout();
        var panel = document.getElementById(PANEL_ID);
        if (panel) panel.remove();
        var styleEl = document.getElementById(STYLE_ID);
        if (styleEl) styleEl.remove();
      };
    })();
  `;

  function inject() {
    const parent = document.head || document.documentElement || document.body;
    if (parent) {
      parent.appendChild(script);
    } else {
      setTimeout(inject, 10);
    }
  }
  inject();
})();
// ==/Antigravity Context HUD==
