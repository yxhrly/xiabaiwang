// Cloudflare 迁移部署脚本（幂等）：建 Named Tunnel → 配 ingress → 写 DNS → 绑 GitHub Pages
// 前置：.secrets/cloudflare-token.txt（Account:Cloudflare Tunnel:Edit + Zone:DNS:Edit）
//       .secrets/github-token.txt（已有）；用法：node scripts/cloudflare-deploy.js
"use strict";
const fs = require("fs");
const path = require("path");

const SECRETS = "E:/办公/AI产物/.secrets";
const GAME_HOST = "xiabaiwang.dpdns.org";
const PAGES_HOST = "www.xiabaiwang.dpdns.org";
const PAGES_TARGET = "yxhrly.github.io";
const ORIGIN = "http://localhost:8080";
const TUNNEL_NAME = "xiabaiwang";
const REPO = "yxhrly/xiabaiwang";

const readSecret = (name) => {
  const p = path.join(SECRETS, name);
  if (!fs.existsSync(p)) { console.error("missing " + p); process.exit(1); }
  return fs.readFileSync(p, "utf8").trim();
};

const cf = async (token, method, url, body) => {
  const res = await fetch("https://api.cloudflare.com/client/v4" + url, {
    method,
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30000),
  });
  const j = await res.json();
  if (!j.success) {
    console.error("FAIL " + method + " " + url + " HTTP " + res.status + ": " + JSON.stringify(j.errors || j).slice(0, 400));
    throw new Error("cloudflare api failed");
  }
  return j.result;
};

async function main() {
  const cfToken = readSecret("cloudflare-token.txt");

  const accounts = await cf(cfToken, "GET", "/accounts");
  const account = accounts[0];
  if (!account) throw new Error("no account for token");
  console.log("[1] account: " + account.name + " (" + account.id + ")");

  const zones = await cf(cfToken, "GET", "/zones?per_page=50");
  const zone = zones.find((z) => GAME_HOST.endsWith("." + z.name)) || zones[0];
  if (!zone) throw new Error("no zone for token (check DNS:Edit scope)");
  console.log("[2] zone: " + zone.name + " (" + zone.id + ") status=" + zone.status);

  const tokenStore = path.join(SECRETS, "tunnel-token.txt");
  let tunnels = await cf(cfToken, "GET", "/accounts/" + account.id + "/cfd_tunnel?name=" + TUNNEL_NAME);
  let tunnel = tunnels[0];
  let runToken = fs.existsSync(tokenStore) ? fs.readFileSync(tokenStore, "utf8").trim() : null;

  if (tunnel && !runToken) {
    console.log("[3] tunnel exists without stored token, recreating: " + tunnel.id);
    await cf(cfToken, "DELETE", "/accounts/" + account.id + "/cfd_tunnel/" + tunnel.id);
    tunnel = null;
  }
  if (!tunnel) {
    tunnel = await cf(cfToken, "POST", "/accounts/" + account.id + "/cfd_tunnel", {
      name: TUNNEL_NAME, config_src: "cloudflare",
    });
    runToken = tunnel.token;
    fs.writeFileSync(tokenStore, runToken);
    console.log("[3] created tunnel: " + tunnel.id + " (run token saved)");
  } else {
    console.log("[3] reuse tunnel: " + tunnel.id);
  }

  await cf(cfToken, "PUT", "/accounts/" + account.id + "/cfd_tunnel/" + tunnel.id + "/configurations", {
    config: { ingress: [
      { hostname: GAME_HOST, service: ORIGIN },
      { service: "http_status:404" },
    ] },
  });
  console.log("[4] ingress: " + GAME_HOST + " -> " + ORIGIN);

  const ensureCname = async (name, content, proxied) => {
    const list = await cf(cfToken, "GET", "/zones/" + zone.id + "/dns_records?type=CNAME&name=" + encodeURIComponent(name));
    if (list.length) {
      const rec = list[0];
      if (rec.content !== content || rec.proxied !== proxied) {
        await cf(cfToken, "PUT", "/zones/" + zone.id + "/dns_records/" + rec.id, { type: "CNAME", name, content, proxied });
        console.log("[5] DNS updated " + name + " -> " + content + " proxied=" + proxied);
      } else {
        console.log("[5] DNS ok " + name + " -> " + content);
      }
    } else {
      await cf(cfToken, "POST", "/zones/" + zone.id + "/dns_records", { type: "CNAME", name, content, proxied });
      console.log("[5] DNS created " + name + " -> " + content + " proxied=" + proxied);
    }
  };
  await ensureCname(GAME_HOST, tunnel.id + ".cfargotunnel.com", true);
  await ensureCname(PAGES_HOST, PAGES_TARGET, false);

  const ghToken = readSecret("github-token.txt");
  const gh = await fetch("https://api.github.com/repos/" + REPO + "/pages", {
    method: "PATCH",
    headers: {
      Authorization: "Bearer " + ghToken,
      Accept: "application/vnd.github+json",
      "Content-Type": "application/json",
      "User-Agent": "xiabaiwang-deploy",
    },
    body: JSON.stringify({ cname: PAGES_HOST, https_enforcement: "enforce" }),
    signal: AbortSignal.timeout(30000),
  });
  const ghText = await gh.text();
  if (gh.status === 200) {
    const j = JSON.parse(ghText);
    console.log("[6] GitHub Pages cname=" + j.cname + " status=" + j.status);
  } else {
    console.log("[6] GitHub Pages PATCH -> " + gh.status + ": " + ghText.slice(0, 300));
  }

  console.log("");
  console.log("done. next: powershell -ExecutionPolicy Bypass -File scripts\\run-tunnel.ps1");
}

main().catch((e) => {
  console.error("DEPLOY FAILED: " + e.message);
  process.exit(1);
});
