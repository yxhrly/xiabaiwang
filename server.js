"use strict";

/**
 * 瞎掰王联机服务器（Node.js 版，零第三方依赖）
 *
 * 与 Java 版（server/src/xiabaiwang）实现完全相同的协议，前端 public/ 通用：
 *   GET  /api/ping             健康检查
 *   GET  /api/state?room&token 拉取房间状态
 *   POST /api/create           创建房间（主设备）
 *   POST /api/join             加入房间（玩家）
 *   POST /api/action           游戏动作
 *   其余路径                    托管 public/ 静态文件
 *
 * 规则依据见 RULES.md：全场同一个词，老实人看词义，大聪明（公开）指认老实人，
 * 指认对双方得分 / 指认错被指认者得分，黄牌「净他喵扯淡」-1/+1/-3。
 */

const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PORT = Number(process.env.PORT) || 8080;
const PUBLIC_DIR = path.resolve(process.env.PUBLIC_DIR || "public");
const WORDS_FILE = process.env.WORDS_FILE || path.join("wordpacks", "words.json");

const MIN_PLAYERS = 3;
const MAX_PLAYERS = 9;
const WARN_PENALTY = 1;   // 瞎掰人吃黄牌扣分
const WARN_REWARD = 1;    // 大聪明黄牌命中奖励
const WARN_WRONG = 3;     // 大聪明黄牌冤枉老实人扣分
const EXPLAIN_MAX = 40;   // 解释字数上限
const ROOM_IDLE_MS = 3 * 60 * 60 * 1000;
const ONLINE_WINDOW_MS = 6000;
const MAX_BODY = 16 * 1024;
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

/* ---------------- 词库 ---------------- */

function loadWords() {
  try {
    const raw = JSON.parse(fs.readFileSync(WORDS_FILE, "utf8"));
    const words = [];
    for (const item of Array.isArray(raw) ? raw : []) {
      const w = String(item.w || "").trim();
      const m = String(item.m || "").trim();
      if (!w || !m) continue;
      words.push({ w, p: String(item.p || "").trim(), m });
    }
    if (words.length) return words;
  } catch (e) {
    console.error("[wordbook] failed to load " + WORDS_FILE + ": " + e.message);
  }
  // 兜底：保证服务永远能开起来
  return [
    { w: "瞎掰", p: "xiā bāi", m: "胡说八道，没有根据地乱说一通" },
    { w: "老实人", p: "lǎo shi rén", m: "诚实、不说谎的人" },
    { w: "大聪明", p: "dà cōng ming", m: "调侃语，指自以为很聪明的人" },
  ];
}

const WORDS = loadWords();

/* ---------------- 工具 ---------------- */

const now = () => Date.now();
const genToken = () => crypto.randomBytes(16).toString("hex");

function genCode(rooms) {
  for (;;) {
    let code = "";
    const buf = crypto.randomBytes(6);
    for (let i = 0; i < 6; i++) code += CODE_ALPHABET[buf[i] % CODE_ALPHABET.length];
    if (!rooms.has(code)) return code;
  }
}

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function sanitizeName(raw) {
  return String(raw || "")
    .replace(/[\u0000-\u001f\u007f<>]/g, "")
    .trim()
    .slice(0, 10);
}

function stripControl(s) {
  return String(s || "").replace(/[\u0000-\u001f\u007f]/g, "");
}

function uniqueName(players, base) {
  let name = base;
  let n = 2;
  let clash = true;
  while (clash) {
    clash = players.some((p) => p.name === name);
    if (clash) name = base.slice(0, 8) + n++;
  }
  return name;
}

/* ---------------- 房间与状态机 ---------------- */

const rooms = new Map();

function createRoom() {
  const room = {
    code: genCode(rooms),
    hostToken: genToken(),
    phase: "lobby",
    roundIdx: 0,
    settings: { totalRounds: 5, scoreRight: 2, scoreWrong: 2, warnEnabled: true, chiefMode: "random", offlineMode: false },
    players: [],
    word: null,
    deck: [],          // 本局词牌库（洗过的下标），抽完自动回洗
    usedWords: new Set(), // 本局已出现过的词：一局之内绝不重复
    chiefId: null,
    honestId: null,
    accusedId: null,
    warnTargetId: null,
    warnUsed: false,
    timerEndsAt: 0,     // 多设备线下模式的同步倒计时（epoch ms，0=未设置）
    chiefCursor: 0,
    updatedAt: now(),
    hostLastSeen: now(),
    createdAt: now(),
  };
  rooms.set(room.code, room);
  return room;
}

const touch = (room) => { room.updatedAt = now(); };
const byId = (room, id) => room.players.find((p) => p.id === id) || null;
const byToken = (room, token) => room.players.find((p) => p.token === token) || null;
const chief = (room) => byId(room, room.chiefId);
const honest = (room) => byId(room, room.honestId);

function roleOf(room, playerId) {
  if (playerId === room.chiefId) return "chief";
  if (playerId === room.honestId) return "honest";
  return "bluffer";
}

function explainers(room) {
  return room.players.filter((p) => p.id !== room.chiefId);
}

/* ---------------- 离线判定（6 秒无心跳 = 离线） ----------------
 * 离线者不参与游戏：不占重要身份、不阻塞看词/解释的完成条件；
 * chief/honest 掉线时自动重新分配身份（只从在线玩家中抽）。 */

const ONLINE_MS = 6000;
const isOnline = (p, t) => now() - p.lastSeen < ONLINE_MS;
const onlinePlayers = (room) => room.players.filter((p) => isOnline(p, now()));

const allReady = (room) => onlinePlayers(room).every((p) => p.ready);
const allExplained = (room) =>
  explainers(room).filter((p) => isOnline(p, now())).every((p) => p.explained);

/** 从在线池重新分配 chief/honest，清空本轮进度，回到看词阶段。 */
function reassignRoles(room, pool) {
  const chiefP = pool[Math.floor(Math.random() * pool.length)];
  const rest = pool.filter((p) => p.id !== chiefP.id);
  const honestP = rest[Math.floor(Math.random() * rest.length)];
  const gone = room.players.filter((p) => !isOnline(p, now())).map((p) => p.name).join("、");
  room.chiefId = chiefP.id;
  room.honestId = honestP.id;
  room.accusedId = null;
  room.warnTargetId = null;
  room.warnUsed = false;
  room.players.forEach((p) => {
    p.ready = false; p.explained = false; p.explanation = ""; p.warned = false; p.delta = 0;
  });
  room.phase = "read";
  room.notice = `${gone} 离线，已重新分配身份（词不变，请重新看词）`;
}

/** 游戏进行中检测：重要身份离线 → 立即重抽。返回是否发生了重抽。 */
function checkOffline(room) {
  if (room.phase !== "read" && room.phase !== "explain" && room.phase !== "accuse") return false;
  const t = now();
  const c = chief(room);
  const h = honest(room);
  const chiefOff = c && !isOnline(c, t);
  const honestOff = h && !isOnline(h, t);
  if (!chiefOff && !honestOff) return false;
  const pool = onlinePlayers(room);
  if (pool.length < 2) {
    room.notice = "重要身份玩家离线，等待其回来后重新发身份";
    return false;
  }
  reassignRoles(room, pool);
  return true;
}

/** read 全就绪 -> explain（线下协同模式 -> meaning）；explain 全交卷 -> accuse。 */
function advanceIfReady(room) {
  if (room.phase === "read" && allReady(room)) {
    room.phase = room.settings.offlineMode ? "meaning" : "explain";
    room.notice = null;
    touch(room);
    return true;
  }
  if (room.phase === "explain" && allExplained(room)) {
    room.phase = "accuse";
    room.notice = null;
    touch(room);
    return true;
  }
  return false;
}

/** 从牌库取词：一局（含换题）之内保证不重复；牌库抽空自动回洗。 */
function nextWord(room) {
  for (;;) {
    if (!room.deck.length) room.deck = shuffle(WORDS.map((_, i) => i));
    const w = WORDS[room.deck.pop()];
    if (room.usedWords.has(w.w)) continue; // 回洗后撞上本局已用过的词，跳过
    room.usedWords.add(w.w);
    return w;
  }
}

/** 开始新一轮：抽词（局内不重复）、指定大聪明与老实人。 */
function startRound(room) {
  room.word = nextWord(room);
  room.notice = null;
  room.timerEndsAt = 0;
  const n = room.players.length;

  let chiefIdx;
  if (room.settings.chiefMode === "rotate") {
    chiefIdx = room.chiefCursor % n;
    room.chiefCursor++;
  } else {
    chiefIdx = Math.floor(Math.random() * n);
  }
  room.chiefId = room.players[chiefIdx].id;

  const rest = room.players.filter((p) => p.id !== room.chiefId);
  room.honestId = rest[Math.floor(Math.random() * rest.length)].id;

  room.accusedId = null;
  room.warnTargetId = null;
  room.warnUsed = false;
  for (const p of room.players) {
    p.ready = false;
    p.explained = false;
    p.explanation = "";
    p.warned = false;
    p.delta = 0;
  }
  room.phase = "read";
  touch(room);
}

/** 主设备强制推进：线下协同阶段（meaning->discuss->下一轮）与 read/explain 补全。 */
function forceAdvance(room) {
  if (room.phase === "meaning") {
    room.phase = "discuss";
    room.notice = null;
    touch(room);
    return true;
  }
  if (room.phase === "discuss") {
    room.roundIdx++;
    startRound(room);
    return true;
  }
  if (room.phase === "read") {
    room.players.forEach((p) => { p.ready = true; });
  } else if (room.phase === "explain") {
    for (const p of explainers(room)) {
      if (!p.explained) {
        p.explained = true;
        p.explanation = "（没想好，跳过）";
      }
    }
  } else {
    return false;
  }
  return advanceIfReady(room);
}

function scoreRound(room) {
  const c = chief(room);
  const h = honest(room);
  const acc = byId(room, room.accusedId);

  if (room.accusedId != null && room.accusedId === room.honestId) {
    c.delta += room.settings.scoreRight;
    h.delta += room.settings.scoreRight;
  } else if (acc) {
    acc.delta += room.settings.scoreWrong;
  }

  if (room.settings.warnEnabled && room.warnUsed && room.warnTargetId != null) {
    const target = byId(room, room.warnTargetId);
    if (!target) return;
    if (target.id === room.honestId) {
      c.delta -= WARN_WRONG;
    } else {
      target.delta -= WARN_PENALTY;
      c.delta += WARN_REWARD;
    }
    target.warned = true;
  }

  for (const p of room.players) p.score += p.delta;
}

function nextRound(room) {
  room.roundIdx++;
  if (room.roundIdx >= room.settings.totalRounds) {
    room.phase = "final";
  } else {
    startRound(room);
  }
  touch(room);
}

function restart(room) {
  room.roundIdx = 0;
  room.chiefCursor = 0;
  room.deck = [];
  room.usedWords = new Set();
  for (const p of room.players) {
    p.score = 0;
    p.delta = 0;
    p.ready = false;
    p.explained = false;
    p.explanation = "";
    p.warned = false;
  }
  room.word = null;
  room.chiefId = null;
  room.honestId = null;
  room.accusedId = null;
  room.warnTargetId = null;
  room.warnUsed = false;
  room.phase = "lobby";
  touch(room);
}

/* ---------------- 玩家动作（返回 null 表示成功） ---------------- */

function submitExplain(room, player, text) {
  if (room.phase !== "explain") return "现在不是写解释阶段";
  if (player.id === room.chiefId) return "大聪明这一轮不解释，负责听和指认";
  if (player.explained) return "你已经掰完了";
  const t = stripControl(text).trim();
  if (!t) return "不能交白卷，随便掰一个！";
  if (t.length > EXPLAIN_MAX) return `太长了，${EXPLAIN_MAX} 字以内`;
  player.explanation = t;
  player.explained = true;
  advanceIfReady(room);
  touch(room);
  return null;
}

function useWarn(room, player, targetId) {
  if (room.phase !== "accuse") return "现在还不能出黄牌";
  if (player.id !== room.chiefId) return "只有大聪明能出黄牌";
  if (!room.settings.warnEnabled) return "本局关闭了黄牌";
  if (room.warnUsed) return "每轮只能出一次黄牌";
  if (targetId === room.chiefId) return "不能对自己出黄牌";
  const target = byId(room, targetId);
  if (!target) return "目标不存在";
  room.warnTargetId = targetId;
  room.warnUsed = true;
  touch(room);
  return null;
}

function accuseAction(room, player, targetId) {
  if (room.phase !== "accuse") return "现在还不能指认";
  if (player.id !== room.chiefId) return "只有大聪明才能指认老实人";
  if (room.accusedId != null) return "你已经指认过了";
  if (targetId === room.chiefId) return "指认对象无效";
  const target = byId(room, targetId);
  if (!target) return "指认对象无效";
  room.accusedId = targetId;
  scoreRound(room);
  room.phase = "reveal";
  touch(room);
  return null;
}

/* ---------------- 状态下发（与 Java 版逐字段一致） ---------------- */

function wordObj(room, withMeaning) {
  const w = { w: room.word ? room.word.w : "", p: room.word ? room.word.p : "" };
  if (withMeaning && room.word) w.m = room.word.m;
  return w;
}

function buildState(room, role, playerId) {
  checkOffline(room); // 生成状态前先做离线检测（重要身份离线会触发重抽）
  const isHost = role === "host";
  const t = now();

  const state = {
    roomCode: room.code,
    phase: room.phase,
    roundIdx: room.roundIdx,
    totalRounds: room.settings.totalRounds,
    role,
    minPlayers: MIN_PLAYERS,
    maxPlayers: MAX_PLAYERS,
    settings: { ...room.settings },
    players: room.players.map((p) => {
      const o = {
        id: p.id,
        name: p.name,
        score: p.score,
        online: t - p.lastSeen < ONLINE_WINDOW_MS,
        isMe: p.id === playerId,
        ready: p.ready,
        explained: p.explained,
      };
      const revealRoles = room.phase === "reveal" || room.phase === "final";
      if (revealRoles) o.role = roleOf(room, p.id);
      if (isHost || room.phase === "reveal" || room.phase === "final") o.delta = p.delta;
      return o;
    }),
    pending: 0,
    chiefId: room.chiefId,
    accusedId: room.accusedId,
    warnUsed: room.warnUsed,
    warnEnabled: room.settings.warnEnabled,
  };

  if (room.phase !== "lobby" && room.phase !== "final" && room.word) {
    // 游戏桌公开大屏不下发词义；线下协同的 meaning/discuss 阶段全员可见
    state.word = wordObj(room, room.phase === "meaning" || room.phase === "discuss");
    if (room.timerEndsAt) state.timerEndsAt = room.timerEndsAt;
  }
  if (room.notice) state.notice = room.notice; // 离线重抽等系统提示（全员可见）

  if (room.phase === "read") {
    state.pending = onlinePlayers(room).filter((p) => !p.ready).length;
  } else if (room.phase === "explain") {
    state.pending = explainers(room).filter((p) => isOnline(p, now()) && !p.explained).length;
  }

  /* 玩家私有视角 */
  if (!isHost) {
    const me = byId(room, playerId == null ? -1 : playerId);
    if (me && room.phase !== "lobby") {
      const myRole = roleOf(room, me.id);
      state.me = {
        id: me.id,
        name: me.name,
        role: myRole,
        word: wordObj(room, false),
        meaning: myRole === "honest" && room.word ? room.word.m : null,
        explanation: me.explanation,
        explained: me.explained,
        warned: me.warned,
      };
    }
  }

  /* 解释列表：accuse 面向所有人，explain 只给裁判 */
  const showEntries = room.phase === "accuse" || (room.phase === "explain" && isHost);
  if (showEntries) {
    state.entries = explainers(room)
      .filter((p) => p.explained || room.phase === "accuse")
      .map((p) => ({
        id: p.id,
        name: p.name,
        explanation: p.explanation,
        isMe: p.id === playerId,
      }));
  }

  /* 大聪明：黄牌可用性 */
  if (!isHost && playerId != null && playerId === room.chiefId) {
    state.canWarn = room.phase === "accuse" && room.settings.warnEnabled && !room.warnUsed;
  }

  /* 揭晓 */
  if (room.phase === "reveal") {
    state.reveal = {
      word: wordObj(room, true),
      chiefId: room.chiefId,
      honestId: room.honestId,
      accusedId: room.accusedId,
      warnTargetId: room.warnTargetId,
      warnUsed: room.warnUsed,
      warnEnabled: room.settings.warnEnabled,
      result: room.accusedId !== null && room.accusedId === room.honestId ? "right" : "wrong",
      entries: room.players.map((p) => ({
        id: p.id,
        name: p.name,
        role: roleOf(room, p.id),
        explanation: p.explanation,
        delta: p.delta,
        score: p.score,
        accused: p.id === room.accusedId,
        warned: p.warned,
      })),
    };
  }

  /* 最终榜 */
  if (room.phase === "final") {
    const sorted = room.players.slice().sort((a, b) => b.score - a.score);
    const top = sorted.length ? sorted[0].score : 0;
    state.leaderboard = sorted.map((p) => ({ name: p.name, score: p.score }));
    state.winners = sorted.filter((p) => p.score === top).map((p) => p.name);
  }

  return state;
}

/* ---------------- 动作分发（返回 null 表示成功） ---------------- */

function hostAction(room, type, data) {
  switch (type) {
    case "settings": {
      if (room.phase !== "lobby") return "游戏已开始，不能再改设置";
      const s = room.settings;
      s.totalRounds = clamp(num(data, "totalRounds", s.totalRounds), 1, 10);
      s.scoreRight = clamp(num(data, "scoreRight", s.scoreRight), 0, 20);
      s.scoreWrong = clamp(num(data, "scoreWrong", s.scoreWrong), 0, 20);
      s.warnEnabled = bool(data, "warnEnabled", s.warnEnabled);
      s.chiefMode = String(data && data.chiefMode) === "rotate" ? "rotate" : "random";
      s.offlineMode = !!data.offlineMode;
      touch(room);
      return null;
    }
    case "start": {
      if (room.phase !== "lobby") return "游戏已经开始";
      if (room.players.length < MIN_PLAYERS) return `至少需要 ${MIN_PLAYERS} 人`;
      if (room.players.length > MAX_PLAYERS) return `最多 ${MAX_PLAYERS} 人`;
      if (room.players.some((p) => !isOnline(p, now()))) return "有玩家离线，等所有玩家上线后再开始";
      room.roundIdx = 0;
      startRound(room);
      return null;
    }
    case "reroll": {
      if (room.phase !== "read") return "只有看词阶段才能换题";
      startRound(room);
      return null;
    }
    case "force": {
      if (!forceAdvance(room)) return "当前阶段无需推进";
      return null;
    }
    case "timer": {
      if (room.phase !== "meaning" && room.phase !== "discuss") return "只有看词义/讨论阶段可以计时";
      const sec = Math.max(1, Math.min(600, Math.floor(Number(data && data.seconds) || 15)));
      room.timerEndsAt = Date.now() + sec * 1000;
      touch(room);
      return null;
    }
    case "timerStop": {
      room.timerEndsAt = 0;
      touch(room);
      return null;
    }
    case "next": {
      if (room.phase !== "reveal") return "现在还不能进入下一轮";
      nextRound(room);
      return null;
    }
    case "restart": {
      if (room.phase !== "final") return "游戏还没结束";
      restart(room);
      return null;
    }
    case "close":
      return null;
    default:
      return "未知操作";
  }
}

function playerAction(room, player, type, data) {
  switch (type) {
    case "leave": {
      if (room.phase !== "lobby") return "游戏进行中，不能退出";
      return null; // 由调用方移除
    }
    case "ready": {
      if (room.phase !== "read") return "现在不是看词阶段";
      player.ready = true;
      advanceIfReady(room);
      touch(room);
      return null;
    }
    case "explain":
      return submitExplain(room, player, data && data.text);
    case "warn":
      return useWarn(room, player, intOf(data, "targetId", -1));
    case "accuse":
      return accuseAction(room, player, intOf(data, "targetId", -1));
    default:
      return "未知操作";
  }
}

const num = (obj, key, def) => {
  const v = obj ? obj[key] : undefined;
  const n = Number(v);
  return v == null || v === "" || Number.isNaN(n) ? def : Math.trunc(n);
};
const intOf = (obj, key, def) => num(obj, key, def);
const bool = (obj, key, def) => (obj && typeof obj[key] === "boolean" ? obj[key] : def);

/* ---------------- HTTP ---------------- */

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".md": "text/markdown; charset=utf-8",
};

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  });
  res.end(body);
}

const ok = (extra) => ({ ok: true, ...extra });
const err = (msg) => ({ ok: false, error: msg });

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error("body too large"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(new Error("invalid json"));
      }
    });
    req.on("error", reject);
  });
}

function serveStatic(req, res, urlPath) {
  const rel = !urlPath || urlPath === "/" ? "/index.html" : urlPath;
  const full = path.resolve(PUBLIC_DIR, "." + rel);
  const inside = full === PUBLIC_DIR ||
    full.startsWith(PUBLIC_DIR + path.sep);
  if (!inside || !fs.existsSync(full) || !fs.statSync(full).isFile()) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("404 Not Found");
    return;
  }
  const buf = fs.readFileSync(full);
  res.writeHead(200, {
    "Content-Type": MIME[path.extname(full).toLowerCase()] || "application/octet-stream",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
  });
  res.end(req.method === "HEAD" ? undefined : buf);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    const p = url.pathname;

    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
      });
      res.end();
      return;
    }

    if (p.startsWith("/api/")) {
      if (req.method === "GET") {
        if (p === "/api/ping") {
          sendJson(res, 200, ok({ app: "xiabaiwang", server: "node", words: WORDS.length }));
          return;
        }
        if (p === "/api/state") {
          const code = (url.searchParams.get("room") || "").trim().toUpperCase();
          const token = url.searchParams.get("token") || "";
          const room = rooms.get(code);
          if (!room) return sendJson(res, 404, err("房间不存在或已结束"));
          if (token === room.hostToken) {
            room.hostLastSeen = now();
            return sendJson(res, 200, ok({ state: buildState(room, "host", null) }));
          }
          const player = byToken(room, token);
          if (!player) return sendJson(res, 403, err("身份失效，请重新加入"));
          player.lastSeen = now();
          return sendJson(res, 200, ok({ state: buildState(room, "player", player.id) }));
        }

        // 线下模式：不建房间，直接抽词 + 抽身份（编号 1..N）
        if (p === "/api/offline-draw") {
          const n = Math.max(2, Math.min(9, parseInt(url.searchParams.get("players") || "4", 10) || 4));
          const w = WORDS[Math.floor(Math.random() * WORDS.length)];
          const ids = Array.from({ length: n }, (_, i) => i + 1);
          for (let i = ids.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [ids[i], ids[j]] = [ids[j], ids[i]];
          }
          sendJson(res, 200, ok({ word: { w: w.w, p: w.p, m: w.m }, chiefId: ids[0], honestId: ids[1], players: n }));
          return;
        }

        return sendJson(res, 404, err("not found"));
      }

      if (req.method === "POST") {
        let body;
        try {
          body = await readBody(req);
        } catch {
          return sendJson(res, 400, err("请求格式错误"));
        }

        if (p === "/api/create") {
          const room = createRoom();
          return sendJson(res, 200, ok({ roomCode: room.code, hostToken: room.hostToken }));
        }

        if (p === "/api/join") {
          const code = String(body.roomCode || "").trim().toUpperCase();
          const room = rooms.get(code);
          if (!room) return sendJson(res, 404, err("房间不存在或已结束"));
          const token = String(body.token || "");
          const existing = byToken(room, token);
          if (existing) {
            existing.lastSeen = now();
            touch(room);
            return sendJson(res, 200, ok({ roomCode: room.code, token: existing.token, name: existing.name }));
          }
          if (room.phase !== "lobby") return sendJson(res, 409, err("游戏进行中，无法加入"));
          if (room.players.length >= MAX_PLAYERS) return sendJson(res, 409, err(`房间已满（${MAX_PLAYERS} 人）`));
          const name = sanitizeName(body.name);
          if (!name) return sendJson(res, 400, err("请输入昵称"));
          const id = room.players.length ? Math.max(...room.players.map((x) => x.id)) + 1 : 1;
          const player = {
            id,
            name: uniqueName(room.players, name),
            token: genToken(),
            score: 0,
            delta: 0,
            ready: false,
            explained: false,
            explanation: "",
            warned: false,
            lastSeen: now(),
          };
          room.players.push(player);
          touch(room);
          return sendJson(res, 200, ok({ roomCode: room.code, token: player.token, name: player.name }));
        }

        if (p === "/api/action") {
          const code = String(body.roomCode || "").trim().toUpperCase();
          const token = String(body.token || "");
          const type = String(body.type || "");
          const data = body.data && typeof body.data === "object" ? body.data : {};
          const room = rooms.get(code);
          if (!room) return sendJson(res, 404, err("房间不存在或已结束"));

          if (token === room.hostToken) {
            const error = hostAction(room, type, data);
            if (error) return sendJson(res, 400, err(error));
            if (type === "close") {
              rooms.delete(room.code);
              return sendJson(res, 200, ok({ closed: true }));
            }
            return sendJson(res, 200, ok({ state: buildState(room, "host", null) }));
          }

          const player = byToken(room, token);
          if (!player) return sendJson(res, 403, err("身份失效，请重新加入"));
          player.lastSeen = now();
          const error = playerAction(room, player, type, data);
          if (error) return sendJson(res, 400, err(error));
          if (type === "leave") {
            room.players = room.players.filter((x) => x !== player);
            touch(room);
            return sendJson(res, 200, ok({ left: true }));
          }
          return sendJson(res, 200, ok({ state: buildState(room, "player", player.id) }));
        }

        return sendJson(res, 404, err("not found"));
      }

      res.writeHead(405, { "Access-Control-Allow-Origin": "*" });
      res.end();
      return;
    }

    if (req.method === "GET" || req.method === "HEAD") {
      if (p === "/favicon.ico") {
        res.writeHead(204);
        res.end();
        return;
      }
      serveStatic(req, res, p);
      return;
    }

    res.writeHead(405, { "Access-Control-Allow-Origin": "*" });
    res.end();
  } catch (e) {
    console.error(e);
    sendJson(res, 500, err("服务器开小差了，请重试"));
  }
});

/* 闲置房间回收 */
setInterval(() => {
  const t = now();
  for (const [code, room] of rooms) {
    if (t - room.updatedAt > ROOM_IDLE_MS) rooms.delete(code);
  }
}, 10 * 60 * 1000).unref();

server.listen(PORT, "0.0.0.0", () => {
  console.log(`xiabaiwang (node) listening on http://0.0.0.0:${PORT}`);
  console.log(`wordbook: ${WORDS.length} words, public dir: ${PUBLIC_DIR}`);
});

server.on("error", (e) => {
  console.error("server start failed:", e.message);
  process.exit(1);
});
