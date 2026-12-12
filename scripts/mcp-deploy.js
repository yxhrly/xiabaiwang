// 面板 MCP 一键部署：对每个文件 Upload → 本地 TLS PUT（pin+sha 校验）→ Bash mv 到目标 → 重启服务 → 域名验证
// 用法：node scripts/mcp-deploy.js
"use strict";
const fs = require("fs");
const path = require("path");
const tls = require("tls");
const crypto = require("crypto");

const ROOT = "E:/办公/AI产物/xiabaiwang";
const FILES = [
  ["public/offline.js", "/www/wwwroot/xiabaiwang/public/offline.js"],
  ["public/demo.js", "/www/wwwroot/xiabaiwang/public/demo.js"],
  ["server.js", "/www/wwwroot/xiabaiwang/server.js"],
  ["public/index.html", "/www/wwwroot/xiabaiwang/public/index.html"],
  ["wordpacks/words.json", "/www/wwwroot/xiabaiwang/wordpacks/words.json"],
];

const cfg = JSON.parse(fs.readFileSync(path.join(process.env.APPDATA, "btmcp", "config.json"), "utf8"));
const SRV = cfg.servers[0];
let SID = null;
let rpcId = 0;

async function rpc(method, params) {
  const headers = {
    Authorization: "Bearer " + SRV.token,
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
  };
  if (SID) headers["Mcp-Session-Id"] = SID;
  const body = method.startsWith("notifications/")
    ? { jsonrpc: "2.0", method }
    : { jsonrpc: "2.0", id: ++rpcId, method, params };
  const res = await fetch(SRV.endpoint, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60000),
  });
  if (!SID && res.headers.get("mcp-session-id")) SID = res.headers.get("mcp-session-id");
  const text = await res.text();
  const ct = res.headers.get("content-type") || "";
  if (ct.includes("event-stream")) {
    const line = text.split("\n").find((l) => l.startsWith("data:"));
    return line ? JSON.parse(line.slice(5).trim()) : null;
  }
  return text ? JSON.parse(text) : null;
}

async function tool(name, args) {
  const j = await rpc("tools/call", { name, arguments: args });
  if (!j || !j.result) throw new Error(name + " failed: " + JSON.stringify(j).slice(0, 300));
  const t = j.result.content && j.result.content[0] && j.result.content[0].text;
  return t ? JSON.parse(t) : j.result;
}

// 按官方 next_action 的参数做 TLS PUT（SPKI pin 校验）
function putFile(nextAction, localPath) {
  return new Promise((resolve, reject) => {
    const cmd = (nextAction.windows || nextAction.posix || "").replace(/<LOCAL_FILE>/g, localPath);
    const urlM = cmd.match(/https:\/\/[^\s"']+\/upload\/[A-Za-z0-9_\-]+/);
    const tokM = cmd.match(/Bearer\s+([A-Za-z0-9_\-]+)/);
    const pinM = cmd.match(/pinnedpubkey\s+sha256\/\/([A-Za-z0-9+/=]+)/);
    if (!urlM || !tokM) return reject(new Error("cannot parse next_action"));
    const url = new URL(urlM[0]);
    const body = fs.readFileSync(localPath);
    const sock = tls.connect({ host: url.hostname, port: Number(url.port) || 443, rejectUnauthorized: false }, () => {
      try {
        const spki = sock.getPeerX509Certificate().publicKey.export({ type: "spki", format: "der" });
        const pin = crypto.createHash("sha256").update(spki).digest("base64");
        if (pinM && pin !== pinM[1]) throw new Error("PIN MISMATCH");
      } catch (e) {
        sock.destroy();
        return reject(e);
      }
      sock.write(
        "PUT " + url.pathname + " HTTP/1.1\r\nHost: " + url.hostname + ":" + url.port +
        "\r\nAuthorization: Bearer " + tokM[1] +
        "\r\nContent-Type: application/octet-stream\r\nContent-Length: " + body.length +
        "\r\nConnection: close\r\n\r\n"
      );
      sock.write(body);
    });
    let buf = "";
    sock.on("data", (d) => { buf += d.toString("utf8"); });
    sock.on("error", reject);
    sock.on("close", () => {
      const payload = buf.slice(buf.indexOf("\r\n\r\n") + 4);
      try {
        const j = JSON.parse(payload);
        if (!j.status) return reject(new Error("upload rejected: " + JSON.stringify(j).slice(0, 200)));
        if (j.expected_sha256_matched === false) return reject(new Error("sha256 mismatch"));
        resolve(j);
      } catch (e) {
        reject(new Error("bad upload response: " + payload.slice(0, 200)));
      }
    });
  });
}

async function main() {
  await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "xiabaiwang-deploy", version: "1.0" } });
  await rpc("notifications/initialized");
  console.log("[mcp] session ready");

  for (const [rel, target] of FILES) {
    const local = path.join(ROOT, rel).replace(/\\/g, "/");
    const buf = fs.readFileSync(local);
    const sha = crypto.createHash("sha256").update(buf).digest("hex");
    const up = await tool("Upload", { file_name: path.basename(local), size: buf.length, sha256: sha });
    if (!up.file_id || !up.next_action) throw new Error("Upload no session: " + JSON.stringify(up).slice(0, 200));
    const staged = await putFile(up.next_action, local);
    const mv = await tool("Bash", { command: "mv -f '" + staged.path + "' '" + target + "'", description: "deploy " + rel });
    if (mv.status === false) throw new Error("mv failed: " + mv.msg);
    console.log("[ok]", rel, "->", target, `(${buf.length}B, sha ok)`);
  }

  console.log("[restart] systemctl restart xiabaiwang");
  const rs = await tool("Bash", { command: "systemctl restart xiabaiwang && sleep 2 && systemctl is-active xiabaiwang", description: "restart game server" });
  console.log("restart:", JSON.stringify(rs).slice(0, 300));

  await new Promise((r) => setTimeout(r, 2500));
  const ping = await fetch("https://xiabaiwang.dpdns.org/api/ping", { signal: AbortSignal.timeout(20000) });
  const pj = await ping.json();
  console.log("domain ping:", ping.status, JSON.stringify(pj));
  if (!pj.ok || pj.words !== 100) throw new Error("verify failed: words=" + pj.words);
  console.log("DEPLOY DONE: words=" + pj.words);
}

main().catch((e) => {
  console.error("DEPLOY FAILED:", e.message);
  process.exit(1);
});
