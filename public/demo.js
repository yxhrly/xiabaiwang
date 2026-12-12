// 演示模式控制台（六人全自动循环，供录屏宣传）——由 index.html 在主脚本前引入
// 依赖主脚本全局：TEST / startTest / testLog / errHTML / document / window / location
"use strict";

const DEMO_NAMES = ["阿强", "小美", "老李", "小帅", "莉莉", "大壮"];

function renderDemoConsole(err) {
  const app = document.getElementById("app");
  app.innerHTML = `
    <div class="demo-page fade">
      ${err ? errHTML(err) : ""}
      <div class="demo-bar">
        <span class="demo-logo">瞎掰王</span>
        <span class="demo-slogan">一个词 · 一句谎 · 谁是老实人？</span>
        <span class="demo-domain">xiabaiwang.dpdns.org</span>
        <span style="flex:1"></span>
        <button class="btn danger" id="demoStopBtn">⏹ 停止演示</button>
        <a class="btn ghost" href="/" style="text-decoration:none">退出</a>
      </div>
      <div class="demo-status" id="testStatus"><span class="pill">演示准备中…</span></div>
      <div class="demo-log" id="testLog">🎬 演示模式：六名玩家全自动对局，每局 3 轮，结束后自动开下一局——整屏已按录屏布局排版。</div>
      <div class="test-grid rec" id="testGrid"></div>
    </div>`;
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
