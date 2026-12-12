// 面板 MCP 发现：initialize 握手 -> tools/list，打印工具清单
// 用法：node scripts/mcp-discover.js
"use strict";
const fs = require("fs");
const path = require("path");
const os = require("os");

const cfgPath = path.join(process.env.APPDATA || "", "btmcp", "config.json");
const cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
const srv = cfg.servers[0];
const URL_ = srv.endpoint;
const AUTH = "Bearer " + srv.token;

function parseBody(res, text) {
  const ct = res.headers.get("content-type") || "";
  if (ct.includes("event-stream")) {
    // SSE: take first data: line
    const line = text.split("\n").find((l) => l.startsWith("data:"));
    return line ? JSON.parse(line.slice(5).trim()) : null;
  }
  return text ? JSON.parse(text) : null;
}

async function rpc(method, params, id, sessionId) {
  const headers = {
    Authorization: AUTH,
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
  };
  if (sessionId) headers["Mcp-Session-Id"] = sessionId;
  const body = id != null
    ? { jsonrpc: "2.0", id, method, params }
    : { jsonrpc: "2.0", method };
  const res = await fetch(URL_, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  });
  const text = await res.text();
  const sid = res.headers.get("mcp-session-id");
  return { status: res.status, sid, json: parseBody(res, text), raw: text.slice(0, 300) };
}

async function main() {
  const init = await rpc("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "xiabaiwang-deploy", version: "1.0" },
  }, 1);
  console.log("initialize:", init.status, init.json ? JSON.stringify(init.json.result?.serverInfo || init.json).slice(0, 200) : init.raw);
  const sid = init.sid;
  await rpc("notifications/initialized", undefined, null, sid);
  const list = await rpc("tools/list", {}, 2, sid);
  if (!list.json || !list.json.result) {
    console.log("tools/list raw:", list.status, list.raw);
    process.exit(1);
  }
  const tools = list.json.result.tools || [];
  console.log("tools:", tools.length);
  for (const t of tools) {
    console.log(" -", t.name, "|", (t.description || "").replace(/\s+/g, " ").slice(0, 90));
  }
}

main().catch((e) => {
  console.error("ERR", e.message);
  process.exit(1);
});
