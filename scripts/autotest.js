// 无头自动测试：在 Node vm 中执行 public/index.html 的脚本，
// 以「测试模式」身份启动（location.search="?test=1" + 密码标记），
// 让页面内置机器人对真实运行中的服务器（默认 http://localhost:8080）自动打满 3 轮，
// 校验最终计分总和 = 7（猜对 2+2 / 猜错 +2 / 黄牌 -1+1 / 黄牌冤枉 -3）。
//
// 用法：先启动服务器（node server.js），再 node scripts/autotest.js
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ORIGIN = process.env.TEST_ORIGIN || "http://localhost:8080";
const htmlPath = path.join(__dirname, "..", "public", "index.html");
const html = fs.readFileSync(htmlPath, "utf8");
const m = html.match(/<script>([\s\S]*?)<\/script>/);
if (!m) {
  console.error("FAIL: no <script> block in public/index.html");
  process.exit(1);
}
const src = m[1];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function makeEl() {
  return {
    innerHTML: "",
    textContent: "",
    value: "",
    checked: true,
    dataset: {},
    style: {},
    className: "",
    disabled: false,
    addEventListener() {},
    focus() {},
    click() {},
  };
}

const elements = new Map();
const getEl = (id) => {
  if (!elements.has(id)) elements.set(id, makeEl());
  return elements.get(id);
};

const sandbox = {
  console,
  JSON,
  Math,
  Date,
  URLSearchParams,
  encodeURIComponent,
  decodeURIComponent,
  setTimeout,
  clearTimeout,
  setInterval,
  clearInterval,
  document: {
    getElementById: getEl,
    querySelectorAll: () => [],
    addEventListener() {},
  },
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  sessionStorage: { getItem: (k) => (k === "xbw_test" ? "1" : null), setItem() {}, removeItem() {} },
  location: { origin: ORIGIN, search: "?test=1", pathname: "/" },
  confirm: () => true,
  scrollTo() {},
  // 页面里的 fetch 用相对路径，这里补上 origin 打到真实服务器
  fetch: (p, opts) => fetch(new URL(String(p), ORIGIN).toString(), opts),
};
sandbox.window = sandbox;
vm.createContext(sandbox);

let failed = 0;
function check(cond, msg) {
  if (cond) console.log(`  [OK] ${msg}`);
  else {
    console.log(`  [FAIL] ${msg}`);
    failed++;
  }
}

async function main() {
  // 0) 服务器存活检查
  try {
    const r = await fetch(ORIGIN + "/api/ping", { signal: AbortSignal.timeout(5000) });
    const j = await r.json();
    if (!j.ok) throw new Error("bad ping");
    console.log(`== 服务器：${ORIGIN} (${j.server}, ${j.words} words) ==`);
  } catch (e) {
    console.error(`FAIL: 服务器不可达（${ORIGIN}）：${e.message} —— 先启动 node server.js`);
    process.exit(1);
  }

  console.log("== 启动测试模式（密码校验 → 自动开房 → 机器人开打）==");
  vm.runInContext(src, sandbox);

  // 1) 等待机器人打完（TEST.done === true）
  const deadline = Date.now() + 120000;
  for (;;) {
    if (vm.runInContext("TEST.done", sandbox)) break;
    if (Date.now() > deadline) {
      const log = getEl("testLog").textContent;
      console.log("---- testLog ----\n" + log.split("\n").slice(0, 40).join("\n"));
      console.log("FAIL: 自动测试超时（120s）");
      process.exit(1);
    }
    await sleep(400);
  }

  // 2) 取终局状态
  const roomCode = vm.runInContext("TEST.roomCode", sandbox);
  const hostToken = vm.runInContext("TEST.hostToken", sandbox);
  const res = await fetch(`${ORIGIN}/api/state?room=${encodeURIComponent(roomCode)}&token=${encodeURIComponent(hostToken)}`);
  const data = await res.json();
  const s = data.state;
  const log = getEl("testLog").textContent;

  console.log("== 校验终局 ==");
  check(data.ok, "终局状态可读取");
  check(s.phase === "final", `phase=final（实际 ${s.phase}）`);
  check(s.players.length === 6, `6 名玩家（实际 ${s.players.length}）`);
  const sum = s.players.reduce((a, p) => a + p.score, 0);
  check(sum === 7, `总分和 = 7（实际 ${sum}）—— 覆盖 猜对+2+2 / 猜错+2 / 黄牌-1+1 / 冤枉-3`);
  check(s.leaderboard && s.leaderboard.length === 6, "最终榜单 6 人");
  check(s.winners && s.winners.length >= 1, `有冠军：${(s.winners || []).join("、")}`);

  console.log("== 校验日志覆盖的计分路径 ==");
  check(log.includes("自动测试完成"), "日志包含完成标记");
  check(/第 1 轮指认老实人/.test(log), "第 1 轮指认真人（猜对路径）");
  check(/第 2 轮指认瞎掰人/.test(log), "第 2 轮指认瞎掰人（猜错路径）");
  check(log.includes("黄牌打瞎掰人"), "黄牌命中瞎掰人（-1/+1）");
  check(log.includes("黄牌冤枉老实人"), "黄牌冤枉老实人（-3）");
  check(log.includes("结算完成"), "轮次结算日志");

  const gridHtml = getEl("testGrid").innerHTML;
  const frames = (gridHtml.match(/<iframe /g) || []).length;
  check(frames === 7, `一屏 7 个面板 iframe（主桌 + 6 玩家，实际 ${frames}）`);
  check(gridHtml.includes(`token=${encodeURIComponent(hostToken)}`), "主桌面板指向 host token");

  console.log("== 最终战绩 ==");
  for (const p of s.leaderboard) console.log(`  ${p.name}: ${p.score}`);

  if (failed) {
    console.log(`\n${failed} CHECK(S) FAILED`);
    process.exit(1);
  }
  console.log("\nALL AUTOTEST CHECKS PASSED");
  process.exit(0);
}

main().catch((e) => {
  console.error("FAIL:", e);
  process.exit(1);
});
