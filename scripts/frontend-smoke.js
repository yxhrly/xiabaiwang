// 前端冒烟测试：用 Node vm + DOM 桩执行 public/index.html 的脚本，
// 覆盖 主设备/玩家 × 所有阶段 的渲染路径，捕获运行时异常。
// 用法：node scripts/frontend-smoke.js
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const htmlPath = path.join(__dirname, "..", "public", "index.html");
const html = fs.readFileSync(htmlPath, "utf8");
const m = html.match(/<script>([\s\S]*?)<\/script>/);
if (!m) {
  console.error("FAIL: no <script> block found");
  process.exit(1);
}
const src = m[1];

function makeEl() {
  return {
    innerHTML: "",
    value: "",
    checked: true,
    dataset: {},
    style: {},
    textContent: "",
    className: "",
    addEventListener() {},
    focus() {},
  };
}

const app = makeEl();
const sandbox = {
  console,
  JSON,
  Math,
  Date,
  URLSearchParams,
  document: {
    getElementById: (id) => (id === "app" ? app : makeEl()),
    querySelectorAll: () => [],
    addEventListener() {},
  },
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  location: { origin: "http://localhost:8080", search: "", pathname: "/" },
  fetch: async () => ({ json: async () => ({ ok: false, error: "stub" }) }),
  setInterval: () => 0,
  clearInterval() {},
  setTimeout: () => 0,
  clearTimeout() {},
  confirm: () => true,
  scrollTo() {},
  encodeURIComponent,
  decodeURIComponent,
};
sandbox.window = sandbox;
vm.createContext(sandbox);

let failed = 0;
function check(label, fn) {
  try {
    fn();
    if (!app.innerHTML || app.innerHTML.length < 50) throw new Error("empty render");
    if (/undefined|NaN|\[object Object\]/.test(app.innerHTML.replace(/undefined(?=<\/|>)/g, ""))) {
      // 宽松提示：仅当出现明显渲染污染时告警
      const hit = app.innerHTML.match(/.{0,40}(undefined|NaN|\[object Object\]).{0,40}/);
      if (hit) console.log(`  [WARN] ${label}: suspicious output -> ${hit[0].replace(/\s+/g, " ")}`);
    }
    console.log(`  [OK] ${label}`);
  } catch (e) {
    failed++;
    console.log(`  [FAIL] ${label}: ${e.message}`);
  }
}

vm.runInContext(src, sandbox);

const baseSettings = { totalRounds: 5, scoreRight: 2, scoreWrong: 2, warnEnabled: true, chiefMode: "random" };
function players(roles) {
  return roles.map((role, i) => ({
    id: i + 1,
    name: ["阿强", "小美", "老李"][i],
    score: i,
    online: true,
    isMe: false,
    ready: role !== "bluffer",
    explained: role !== "bluffer",
    role,
    delta: 1,
  }));
}
function hostState(phase) {
  const s = {
    roomCode: "ABC123",
    phase,
    roundIdx: phase === "final" ? 4 : 1,
    totalRounds: 5,
    role: "host",
    minPlayers: 3,
    maxPlayers: 9,
    settings: baseSettings,
    players: players(["chief", "honest", "bluffer"]),
    pending: phase === "read" ? 1 : 0,
    chiefId: 1,
    honestId: 2,
    accusedId: phase === "reveal" || phase === "final" ? 3 : null,
    warnUsed: phase === "reveal",
    warnEnabled: true,
  };
  if (!["lobby", "final"].includes(phase)) s.word = { w: "露马脚", p: "lòu mǎ jiǎo", m: "隐瞒的破绽暴露出来" };
  if (phase === "explain" || phase === "accuse") {
    s.entries = [
      { id: 2, name: "小美", explanation: "形容人得意忘形的样子", isMe: false },
      { id: 3, name: "老李", explanation: "一种古代祭祀口诀", isMe: false },
    ];
  }
  if (phase === "reveal") {
    s.reveal = {
      word: { w: "露马脚", p: "lòu mǎ jiǎo", m: "隐瞒的破绽暴露出来" },
      chiefId: 1,
      honestId: 2,
      accusedId: 3,
      warnTargetId: 3,
      warnUsed: true,
      warnEnabled: true,
      result: "wrong",
      entries: [
        { id: 1, name: "阿强", role: "chief", explanation: "—", delta: 1, score: 4, accused: false, warned: false },
        { id: 2, name: "小美", role: "honest", explanation: "形容人得意忘形", delta: 0, score: 3, accused: false, warned: false },
        { id: 3, name: "老李", role: "bluffer", explanation: "祭祀口诀", delta: 3, score: 6, accused: true, warned: true },
      ],
    };
  }
  if (phase === "final") {
    s.leaderboard = [{ name: "老李", score: 9 }, { name: "小美", score: 5 }, { name: "阿强", score: 3 }];
    s.winners = ["老李"];
  }
  return s;
}
function playerState(phase, myRole) {
  const s = hostState(phase);
  s.role = "player";
  s.players = s.players.map((p, i) => ({ ...p, isMe: p.role === myRole }));
  const meId = s.players.find((p) => p.isMe).id;
  s.me = {
    id: meId,
    name: "我",
    role: myRole,
    word: { w: "露马脚", p: "lòu mǎ jiǎo" },
    meaning: myRole === "honest" ? "隐瞒的破绽暴露出来" : null,
    explanation: phase === "reveal" ? "（说过的话）" : "",
    explained: phase !== "read",
    warned: false,
  };
  delete s.honestId;
  if (phase === "explain" && myRole === "chief") {
    s.entries = [
      { id: 2, name: "小美", explanation: "形容人得意忘形的样子", isMe: false },
      { id: 3, name: "老李", explanation: "一种古代祭祀口诀", isMe: false },
    ];
  }
  if (phase === "accuse") {
    s.entries = [
      { id: 2, name: "小美", explanation: "形容人得意忘形的样子", isMe: false },
      { id: 3, name: "老李", explanation: "一种古代祭祀口诀", isMe: false },
    ];
    s.canWarn = myRole === "chief";
  }
  return s;
}

console.log("== landing ==");
check("landing view", () => {
  vm.runInContext("session = null; state = null; render();", sandbox);
});

console.log("== test console ==");
check("test console view", () => {
  vm.runInContext("renderTestConsole();", sandbox);
  if (!app.innerHTML.includes("测试模式")) throw new Error("test console missing");
  if (!app.innerHTML.includes("testGrid")) throw new Error("test grid missing");
});

console.log("== host views ==");
for (const phase of ["lobby", "read", "explain", "accuse", "reveal", "final"]) {
  check(`host / ${phase}`, () => {
    sandbox.__s = hostState(phase);
    vm.runInContext(`session = {role:"host", roomCode:"ABC123", token:"x"}; state = __s; lastJSON=""; render();`, sandbox);
  });
}

console.log("== player views ==");
for (const phase of ["lobby", "read", "explain", "accuse", "reveal", "final"]) {
  for (const role of ["chief", "honest", "bluffer"]) {
    if (phase === "lobby" && role !== "chief") continue; // lobby 视图与角色无关
    check(`player(${role}) / ${phase}`, () => {
      sandbox.__s = playerState(phase, role);
      vm.runInContext(`session = {role:"player", roomCode:"ABC123", token:"x"}; state = __s; lastJSON=""; render();`, sandbox);
    });
  }
}

console.log("== deep-link boot (?room=&token=，测试面板用) ==");
(async () => {
  const app2 = makeEl();
  const cache = new Map();
  const get = (id) => {
    if (id === "app") return app2;
    if (!cache.has(id)) cache.set(id, makeEl());
    return cache.get(id);
  };
  const fakeState = {
    roomCode: "ABC123", phase: "lobby", roundIdx: 0, totalRounds: 5, role: "player",
    minPlayers: 3, maxPlayers: 9,
    settings: { totalRounds: 5, scoreRight: 2, scoreWrong: 2, warnEnabled: true, chiefMode: "random" },
    players: [{ id: 1, name: "我", score: 0, online: true, isMe: true, ready: false, explained: false }],
    pending: 0, chiefId: null, accusedId: null, warnUsed: false, warnEnabled: true,
  };
  const sb2 = {
    console, JSON, Math, Date, URLSearchParams, encodeURIComponent, decodeURIComponent,
    setTimeout: () => 0, clearTimeout() {},
    setInterval: () => 0, clearInterval() {},
    document: { getElementById: get, querySelectorAll: () => [], addEventListener() {} },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    location: { origin: "http://localhost:8080", search: "?room=ABC123&token=tok", pathname: "/" },
    fetch: async () => ({ json: async () => ({ ok: true, state: fakeState }) }),
    confirm: () => true,
    scrollTo() {},
  };
  sb2.window = sb2;
  vm.createContext(sb2);
  vm.runInContext(src, sb2);

  const ephemeral = vm.runInContext("session && session.ephemeral === true", sb2);
  check("deep-link session marked ephemeral", () => {
    if (ephemeral !== true) throw new Error("session not ephemeral");
  });
  check("deep-link shows connecting view before first state", () => {
    if (!app2.innerHTML.includes("连接中")) throw new Error("missing connecting view");
  });
  await new Promise((r) => setTimeout(r, 80));
  check("deep-link renders player view after state", () => {
    if (!app2.innerHTML.includes("已加入房间")) throw new Error("missing player view");
  });

  if (failed) {
    console.log(`\n${failed} CHECK(S) FAILED`);
    process.exit(1);
  }
  console.log("\nALL FRONTEND CHECKS PASSED");
})();
