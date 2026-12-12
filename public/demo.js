// 演示模式控制台（六人全自动循环，供录屏宣传）——由 index.html 在主脚本前引入
// 依赖主脚本全局：TEST / startTest / testLog / errHTML / document / window / location
"use strict";

const DEMO_NAMES = ["阿强", "小美", "老李", "小帅", "莉莉", "大壮"];

function renderDemoConsole(err) {
  const app = document.getElementById("app");
  app.innerHTML = `
    <div class="wrap wide fade">
      <div class="hero" style="margin-bottom:10px">
        <div class="logo" style="font-size:clamp(40px,9vw,72px)">瞎掰王</div>
        <div class="tagline" style="font-size:18px">一个词 · 一句谎 · 谁是老实人？</div>
        <div class="tagline" style="margin-top:6px">3~9 人派对游戏 · 撒谎与识谎的对决 · <b style="color:var(--gold)">xiabaiwang.dpdns.org</b></div>
      </div>
      ${err ? errHTML(err) : ""}
      <div class="card">
        <div class="test-status" id="testStatus"><span class="pill">演示准备中…</span></div>
        <div class="btn-row" style="margin-top:0;justify-content:flex-start">
          <button class="btn danger" id="demoStopBtn">⏹ 停止演示</button>
          <a class="btn ghost" href="/" style="text-decoration:none">退出</a>
        </div>
        <div class="test-log" id="testLog">🎬 演示模式：六名玩家全自动对局，每局 3 轮，结束后自动开下一局——直接录屏即可发布。</div>
      </div>
      <div class="test-grid" id="testGrid"></div>
    </div>`;
  window.scrollTo(0, 0);
  const stop = document.getElementById("demoStopBtn");
  if (stop) stop.addEventListener("click", () => {
    TEST.running = false;
    stop.disabled = true;
    testLog("⏹ 演示已停止");
  });
}

// 演示模式入口（事件委托，不依赖主脚本 bind 时机）
document.addEventListener("click", (e) => {
  const t = e.target;
  if (t && t.closest && t.closest("#demoBtn")) {
    location.href = location.pathname + "?mode=demo";
  }
});
