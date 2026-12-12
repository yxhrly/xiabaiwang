// 线下模式（抽身份 / 看解释 / 计时）—— 由 index.html 在加载主脚本前引入，
// 依赖主脚本提供的全局：app / api / esc / wordFont / errHTML / document / window
"use strict";

const OFFLINE = {
  step: "setup",       // setup | draw | read
  players: 4,
  data: null,          // { word:{w,p,m}, chiefId, honestId, players }
  viewerIdx: 1,
  cardOpen: false,
  exposed: false,
  timerTotal: 15,
  timerLeft: 15,
  timerRunning: false,
  timerId: null,
};

function renderOffline(err) {
  const o = OFFLINE;
  const app = document.getElementById("app");
  let body = "";
  if (o.step === "setup") {
    body = `
      <div class="card fade">
        <h3>线下模式 · 设置</h3>
        <div class="muted small" style="margin-bottom:12px">不建房间：抽身份 → 逐人传设备查看 → 看解释 + 计时，配合实体聚会使用。</div>
        <div class="field"><label>玩家人数</label>
          <div class="chip-row">${[3, 4, 5, 6, 7, 8, 9].map((n) => `<button class="chip ${o.players === n ? "active" : ""}" data-on="${n}">${n} 人</button>`).join("")}</div>
        </div>
        <div class="btn-row"><button class="btn btn-primary big" id="onDraw">抽身份</button></div>
      </div>`;
  } else if (o.step === "draw") {
    const d = o.data;
    if (!o.cardOpen) {
      body = `
        <div class="card center fade" style="padding:44px 20px">
          <div class="muted">请把设备交给</div>
          <div style="font-size:clamp(34px,8vw,56px);font-weight:900;background:linear-gradient(92deg,var(--accent2),var(--gold));-webkit-background-clip:text;background-clip:text;color:transparent">${o.viewerIdx} 号玩家</div>
          <div class="muted small">确认只有 TA 在看屏幕</div>
          <div class="btn-row">
            <button class="btn btn-primary big" id="onOpen">我是 ${o.viewerIdx} 号，查看身份</button>
            <button class="btn ghost" id="onReshuffle">重新抽</button>
          </div>
        </div>`;
    } else {
      const myRole = o.viewerIdx === d.chiefId ? "chief" : o.viewerIdx === d.honestId ? "honest" : "bluffer";
      const tag = myRole === "chief" ? '<div class="role-tag chief">你是大聪明</div>'
        : myRole === "honest" ? '<div class="role-tag honest">你是老实人</div>'
        : '<div class="role-tag bluffer">你是瞎掰人</div>';
      const note = myRole === "chief"
        ? '<div class="secret-note">你的任务：听完所有人的解释，指认出老实人；可出一次黄牌「净他喵扯淡」。</div>'
        : myRole === "honest"
          ? '<div class="secret-note">🔑 你是老实人：<b>真实词义在下一环节限时15秒阅读</b>，现在先记住词，别让别人看到你的屏幕。</div>'
          : '<div class="secret-note">词义保密——稍后现场编一个解释，装得越像真的越好！</div>';
      body = `
        <div class="card word-card fade">
          ${tag}
          <div class="word" style="${wordFont(d.word.w.length)}">${esc(d.word.w)}</div>
          <div class="pinyin">${d.word.p ? "【" + esc(d.word.p) + "】" : ""}</div>
          ${note}
          <div class="btn-row"><button class="btn btn-primary big" id="onNext">看好了，给下一位</button></div>
        </div>`;
    }
  } else if (o.step === "read") {
    const d = o.data;
    body = `
      <div class="card center fade">
        <h3>看解释（老实人阅读 · 15 秒限时）</h3>
        <div class="muted small" style="margin-bottom:14px">其他人回避屏幕；点「显示解释」<b>计时自动开始</b>，老实人在倒计时内读完词义。</div>
        <div class="word" style="${wordFont(d.word.w.length)}">${esc(d.word.w)}</div>
        <div class="pinyin">${d.word.p ? "【" + esc(d.word.p) + "】" : ""}</div>
        <div class="btn-row">
          <button class="btn ${o.exposed ? "ghost" : "btn-primary"} big" id="onExpose">${o.exposed ? "收起解释（暂停计时）" : "显示解释并开始计时 ⏱"}</button>
        </div>
        ${o.exposed ? `<div class="meaning" style="max-width:660px;text-align:left;line-height:1.9">${esc(d.word.m)}</div>` : ""}
        <div class="btn-row">
          <button class="btn btn-primary" id="onDiscuss" ${o.exposed ? "" : "disabled"}>看完了，进入自由讨论 👉</button>
          <button class="btn ghost" id="onRestartDraw">重新抽身份</button>
        </div>
      </div>
      <div class="card center fade">
        <h3>计时</h3>
        <div class="logo" id="timerNum" style="font-size:clamp(64px,16vw,140px)">${o.timerLeft}</div>
        <div class="progress" style="max-width:420px;margin:0 auto 16px"><i id="timerBar" style="width:${(o.timerLeft / o.timerTotal) * 100}%"></i></div>
        <div class="field" style="max-width:220px;margin:0 auto"><label>秒数（默认 15）</label><input type="number" id="timerSet" min="1" max="300" value="${o.timerTotal}"></div>
        <div class="btn-row">
          <button class="btn btn-primary big" id="onTimer">${o.timerRunning ? "暂停" : "开始计时"}</button>
          <button class="btn ghost" id="onTimerReset">重置</button>
        </div>
      </div>`;
  } else if (o.step === "discuss") {
    const d = o.data;
    body = `
      <div class="card center fade">
        <h3>自由讨论阶段</h3>
        <div class="muted small" style="margin-bottom:14px">线下口头讨论：老实人照词义说，其他人现场瞎掰；计时可随时重开，用于限时发言。</div>
        <div class="word" style="${wordFont(d.word.w.length)}">${esc(d.word.w)}</div>
        <div class="pinyin">${d.word.p ? "【" + esc(d.word.p) + "】" : ""}</div>
        <div class="btn-row">
          <button class="btn ${o.exposed ? "ghost" : "btn-primary"}" id="onExpose">${o.exposed ? "收起词义" : "再看一眼词义 👁"}</button>
        </div>
        ${o.exposed ? `<div class="meaning" style="max-width:660px;text-align:left;line-height:1.9">${esc(d.word.m)}</div>` : ""}
        <div class="btn-row">
          <button class="btn btn-primary" id="onRestartDraw">再来一轮（重新抽身份）</button>
          <button class="btn ghost" id="onBackSetup">结束（回到设置）</button>
        </div>
      </div>
      <div class="card center fade">
        <h3>发言计时（可选）</h3>
        <div class="logo" id="timerNum" style="font-size:clamp(56px,14vw,120px)">${o.timerLeft}</div>
        <div class="progress" style="max-width:420px;margin:0 auto 16px"><i id="timerBar" style="width:${(o.timerLeft / o.timerTotal) * 100}%"></i></div>
        <div class="field" style="max-width:220px;margin:0 auto"><label>秒数</label><input type="number" id="timerSet" min="1" max="300" value="${o.timerTotal}"></div>
        <div class="btn-row">
          <button class="btn btn-primary big" id="onTimer">${o.timerRunning ? "暂停" : "开始计时"}</button>
          <button class="btn ghost" id="onTimerReset">重置</button>
        </div>
      </div>`;
  }
  app.innerHTML = `<div class="wrap fade">${err ? errHTML(err) : ""}${body}</div>`;
  window.scrollTo(0, 0);
  bindOffline();
}

function stopOfflineTimer() {
  if (OFFLINE.timerId) clearInterval(OFFLINE.timerId);
  OFFLINE.timerId = null;
  OFFLINE.timerRunning = false;
}

function startOfflineTimer() {
  if (OFFLINE.timerLeft <= 0) OFFLINE.timerLeft = OFFLINE.timerTotal;
  OFFLINE.timerRunning = true;
  const btn = document.getElementById("onTimer");
  if (btn) btn.textContent = "暂停";
  OFFLINE.timerId = setInterval(() => {
    OFFLINE.timerLeft = Math.max(0, OFFLINE.timerLeft - 1);
    const n = document.getElementById("timerNum");
    const b = document.getElementById("timerBar");
    if (n) n.textContent = OFFLINE.timerLeft > 0 ? OFFLINE.timerLeft : "时间到！";
    if (b) b.style.width = (OFFLINE.timerLeft / OFFLINE.timerTotal * 100) + "%";
    if (OFFLINE.timerLeft <= 0) {
      stopOfflineTimer();
      const btn2 = document.getElementById("onTimer");
      if (btn2) btn2.textContent = "开始";
    }
  }, 1000);
}

function bindOffline() {
  const on = (id, fn) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener("click", fn);
  };
  document.querySelectorAll("[data-on]").forEach((b) => b.addEventListener("click", () => {
    OFFLINE.players = Number(b.dataset.on);
    renderOffline();
  }));
  on("onDraw", async () => {
    const res = await api(`/api/offline-draw?players=${OFFLINE.players}`);
    if (!res.ok) { renderOffline(res.error || "抽词失败，请确认服务器在运行"); return; }
    OFFLINE.data = res;
    OFFLINE.step = "draw";
    OFFLINE.viewerIdx = 1;
    OFFLINE.cardOpen = false;
    OFFLINE.exposed = false;
    renderOffline();
  });
  on("onReshuffle", () => { OFFLINE.step = "setup"; renderOffline(); });
  on("onOpen", () => { OFFLINE.cardOpen = true; renderOffline(); });
  on("onNext", () => {
    if (OFFLINE.viewerIdx >= OFFLINE.data.players) {
      OFFLINE.step = "read";
      OFFLINE.exposed = false;
      stopOfflineTimer();
      OFFLINE.timerLeft = OFFLINE.timerTotal;
    } else {
      OFFLINE.viewerIdx++;
    }
    OFFLINE.cardOpen = false;
    renderOffline();
  });
  on("onExpose", () => {
    OFFLINE.exposed = !OFFLINE.exposed;
    if (OFFLINE.exposed) {
      // 显示词义即自动开始倒计时（修复：词义先出、计时后开的问题）
      stopOfflineTimer();
      OFFLINE.timerLeft = OFFLINE.timerTotal;
      renderOffline();
      startOfflineTimer();
      return;
    }
    stopOfflineTimer(); // 收起词义即暂停
    renderOffline();
  });
  on("onDiscuss", () => {
    OFFLINE.step = "discuss";
    renderOffline();
  });
  on("onBackSetup", () => {
    stopOfflineTimer();
    OFFLINE.step = "setup";
    OFFLINE.exposed = false;
    renderOffline();
  });
  on("onRestartDraw", () => { stopOfflineTimer(); OFFLINE.step = "setup"; renderOffline(); });
  on("onTimer", () => {
    if (OFFLINE.timerRunning) {
      stopOfflineTimer();
      const btn = document.getElementById("onTimer");
      if (btn) btn.textContent = "开始";
    } else {
      startOfflineTimer();
    }
  });
  on("onTimerReset", () => {
    stopOfflineTimer();
    OFFLINE.timerLeft = OFFLINE.timerTotal;
    renderOffline();
  });
  const set = document.getElementById("timerSet");
  if (set) set.addEventListener("change", () => {
    const v = Math.max(1, Math.min(300, Number(set.value) || 15));
    OFFLINE.timerTotal = v;
    if (!OFFLINE.timerRunning) {
      OFFLINE.timerLeft = v;
      renderOffline();
    }
  });
}

// 入口按钮用事件委托绑定，避免依赖主脚本的 bind 时机
document.addEventListener("click", (e) => {
  const t = e.target;
  if (t && t.closest && t.closest("#offlineBtn")) {
    location.href = location.pathname + "?mode=offline";
  }
});
