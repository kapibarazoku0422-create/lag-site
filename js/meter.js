/* ------------------------------------------------------------------
   世界一重いサイト / 重量計 (meter.js)

   転送量・DOMノード数・JSヒープ・FPS を実測して HUD に出す。
   基準値は阿部寛のホームページの約 27KB。
------------------------------------------------------------------ */
(function () {
  "use strict";

  var ABE_BYTES = 27 * 1024;      // 阿部寛のホームページ ≒ 27KB
  var ABE_NODES = 200;            // ざっくり

  var extraBytes = 0;             // 実行時に生成した分 (画像・CSS・文字列)
  var frames = 0, lastFps = 0, worstFrame = 0, lastT = performance.now();
  var peakFrameAll = 0;           // セッション全体を通した最悪フレーム (減衰しない)

  var el = {};
  ["m-bytes", "m-nodes", "m-heap", "m-fps", "m-frame", "m-load",
   "m-ratio", "m-bar", "cmp-bytes", "cmp-nodes", "cmp-sel"].forEach(function (id) {
    el[id] = document.getElementById(id);
  });

  // ---------------------------------------------------------- 整形
  function human(n) {
    var u = ["B", "KB", "MB", "GB", "TB"], i = 0;
    while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
    return (n < 10 ? n.toFixed(2) : n.toFixed(1)) + " " + u[i];
  }

  function num(n) {
    return Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  }

  // ---------------------------------------------------------- 計測
  // file:// では transferSize が 0 になるので、取れる中で最大の値を使う。
  function transferred() {
    var total = 0;
    try {
      var nav = performance.getEntriesByType("navigation")[0];
      if (nav) total += Math.max(nav.transferSize || 0, nav.encodedBodySize || 0,
                                 nav.decodedBodySize || 0);
      performance.getEntriesByType("resource").forEach(function (r) {
        total += Math.max(r.transferSize || 0, r.encodedBodySize || 0,
                          r.decodedBodySize || 0);
      });
    } catch (e) { /* 計測できない環境では実行時生成分だけ数える */ }
    return total + extraBytes;
  }

  function nodeCount() {
    var n = document.getElementsByTagName("*").length;
    // 子iframe の分も足す (同一オリジンのときだけ読める)
    var ifr = document.getElementsByTagName("iframe");
    for (var i = 0; i < ifr.length; i++) {
      try {
        var d = ifr[i].contentDocument;
        if (d) n += d.getElementsByTagName("*").length;
      } catch (e) { /* クロスオリジンなら諦める */ }
    }
    return n;
  }

  function heapBytes() {
    return (performance.memory && performance.memory.usedJSHeapSize) || 0;
  }

  // 読み込み済みのCSSルール総数。同梱ぶん + 実行時に差し込んだぶん。
  var selCache = -1, selCacheAt = 0;
  function selectorCount() {
    var now = performance.now();
    if (selCache >= 0 && now - selCacheAt < 2000) return selCache;
    var n = 0;
    for (var i = 0; i < document.styleSheets.length; i++) {
      try { n += document.styleSheets[i].cssRules.length; }
      catch (e) { /* クロスオリジンのシートは数えられない */ }
    }
    selCache = n; selCacheAt = now;
    return n;
  }

  function loadMs() {
    var nav = performance.getEntriesByType("navigation")[0];
    if (nav && nav.loadEventEnd > 0) return nav.loadEventEnd - nav.startTime;
    if (performance.timing && performance.timing.loadEventEnd > 0) {
      return performance.timing.loadEventEnd - performance.timing.navigationStart;
    }
    return performance.now();
  }

  // ---------------------------------------------------------- 描画
  function set(id, text) { if (el[id]) el[id].textContent = text; }

  function paint() {
    var b = transferred();
    var n = nodeCount();
    var h = heapBytes();
    var lm = loadMs();

    set("m-bytes", human(b));
    set("m-nodes", num(n));
    set("m-heap", h ? human(h) : "非対応");
    set("m-fps", lastFps ? lastFps.toFixed(0) : "-");
    set("m-frame", worstFrame ? worstFrame.toFixed(0) + " ms" : "-");
    set("m-load", (lm / 1000).toFixed(2) + " 秒");

    set("cmp-bytes", human(b));
    set("cmp-nodes", num(n));
    var sel = selectorCount();
    if (sel) set("cmp-sel", num(sel) + " 個");

    // 総合的な「阿部寛比」。容量・ノード数・メモリを掛け合わせず、
    // いちばん派手に効いている軸をそのまま出す。
    var ratioBytes = b / ABE_BYTES;
    var ratioNodes = n / ABE_NODES;
    var ratio = Math.max(ratioBytes, ratioNodes);
    set("m-ratio", ratio >= 10000 ? num(ratio / 1000) + " 千倍"
                 : ratio >= 1000  ? num(ratio) + " 倍"
                 : ratio.toFixed(1) + " 倍");

    if (el["m-bar"]) {
      // 5000倍で振り切る目盛り
      var pct = Math.min(100, (Math.log10(Math.max(ratio, 1)) / Math.log10(5000)) * 100);
      el["m-bar"].style.width = pct.toFixed(1) + "%";
    }
  }

  // ---------------------------------------------------------- FPS
  var fpsWindowStart = performance.now(), fpsWindowFrames = 0;

  function tick(t) {
    var dt = t - lastT;
    lastT = t;
    if (dt > worstFrame && dt < 60000) worstFrame = dt;
    if (dt > peakFrameAll && dt < 600000) peakFrameAll = dt;
    fpsWindowFrames++;
    frames++;

    if (t - fpsWindowStart >= 500) {
      lastFps = (fpsWindowFrames * 1000) / (t - fpsWindowStart);
      fpsWindowStart = t;
      fpsWindowFrames = 0;
      worstFrame = Math.max(worstFrame * 0.7, dt); // ゆっくり戻す
      paint();
    }
    requestAnimationFrame(tick);
  }

  // ---------------------------------------------------------- 公開API
  window.METER = {
    addBytes: function (n) { extraBytes += n; },
    bytes: transferred,
    nodes: nodeCount,
    human: human,
    num: num,
    paint: paint,
    selectors: selectorCount,
    peakFrame: function () { return peakFrameAll; },
    fps: function () { return lastFps; },
    reset: function () { extraBytes = 0; worstFrame = 0; paint(); }
  };

  // ---------------------------------------------------------- 起動
  requestAnimationFrame(tick);
  window.addEventListener("load", function () { setTimeout(paint, 60); });
  paint();

  var toggle = document.getElementById("hud-toggle");
  if (toggle) {
    toggle.addEventListener("click", function () {
      var hud = document.getElementById("hud");
      var collapsed = hud.classList.toggle("collapsed");
      toggle.textContent = collapsed ? "開く" : "閉じる";
      toggle.setAttribute("aria-expanded", String(!collapsed));
    });
  }
})();
