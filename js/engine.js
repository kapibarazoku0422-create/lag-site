/* ------------------------------------------------------------------
   世界一重いサイト / 重量エンジン (engine.js)

   方針: ボタンも操作もない。開いた瞬間からサイトが自分で重量を積む。
   狙いは「20万円クラスのゲーミングPCでも、かろうじて開けるかどうか」。
   非力なPCは開ききる前にタブごと力尽きる。
   最後まで積みきってブラウザが生き残ったら、祝福画面を出す。

   サーバー不要。重量はブラウザ内で生成するので静的ホスティングで動く。
------------------------------------------------------------------ */
(function () {
  "use strict";

  var BUILD = "v4";   // ← index.html の ?v= と一致していれば最新。ズレていたらキャッシュ。

  var params = new URLSearchParams(location.search);
  var CHILD_DEPTH = parseInt(params.get("d") || "-1", 10);   // iframe の深さ
  var IS_CHILD = CHILD_DEPTH >= 0;
  if (IS_CHILD) document.documentElement.classList.add("is-child");

  (function stampBuild() {
    var b = document.getElementById("build-badge");
    if (b) b.textContent = "build " + BUILD;
  })();

  var TEST = params.has("test");   // ?test=1 で軽い構成 (動作確認用)

  // ------------------------------------------------ 重量の設定
  // クエリで上書き可能: ?bricks=&css=&mem=&img=
  function conf(key, full, test) {
    var q = params.get(key);
    if (q !== null && q !== "") return parseInt(q, 10);
    return TEST ? test : full;
  }
  // 既定値は「20万円クラスのゲーミングPCが、かろうじて開ききれるか」の縁を狙う。
  // これ以上を望むなら ?bricks=&css=&mem=&img= で盛れる。落ちても保証はしない。
  var CFG = {
    bricks: conf("bricks", 350000, 3000),   // ×2 が DOM ノード数 (= 約70万)
    css: conf("css", 350000, 2000),         // 実行時に生成するセレクタ数 (+同梱8万)
    mem: conf("mem", 3072, 128),            // 確保する MB
    img: conf("img", 16, 1),                // その場で生成するノイズ画像の枚数
    net: conf("net", 40, 2),                // ネットワークで取り直す画像の回数 (実転送)
    block: conf("block", 18000, 500),       // 主スレッドを実際に止める合計ms
    ray: TEST ? 1 : 3,                      // レイトレの解像度倍率 (3 = 960x720)
    frames: TEST ? 0 : 3                    // 追加で開く重いiframe (非再帰)
  };

  // ================================================================ 状態
  var S = {
    bricks: 0, cssRules: 0, images: 0, frames: 0,
    ballast: [], parsed: null, memBytes: 0,
    blur: false, shadow: false, layout: false, ray: false, rayScale: 1,
    dead: false
  };

  var $ = function (id) { return document.getElementById(id); };
  var field = $("field"), gallery = $("gallery"), framesBox = $("frames"),
      canvas = $("ray");

  // 主スレッドを塞ぐ前に描画を1回通すための小休止。
  // 裏タブでは rAF が止まるので、タイマー側でも必ず進むようにしておく。
  // ついでに「息継ぎからここまで主スレッドを何ms塞いだか」を測り、
  // 最長のフリーズ時間を記録する (rAF に依存しない実測)。
  var lastYield = performance.now(), maxBlock = 0;
  function breathe() {
    var block = performance.now() - lastYield;
    if (block > maxBlock && block < 600000) maxBlock = block;
    return new Promise(function (resolve) {
      var done = false;
      var fin = function () {
        if (done) return;
        done = true; lastYield = performance.now(); resolve();
      };
      requestAnimationFrame(function () { setTimeout(fin, 0); });
      setTimeout(fin, 250);
    });
  }

  // ================================================================ 手口 1: DOMノード
  async function addBricks(count, onProgress) {
    if (!field) return;
    var made = 0;
    while (made < count) {
      var batch = Math.min(2000, count - made);
      var frag = document.createDocumentFragment();
      for (var i = 0; i < batch; i++) {
        var n = S.bricks + made + i;
        var b = document.createElement("div");
        // 生成CSSのセレクタ (.gN .heavy-N > span[data-n]) に噛ませて、
        // スタイル解決のコストを実際に発生させる。
        b.className = "brick heavy-" + (n % 9999) + " g" + (n % 4096);
        var sp = document.createElement("span");
        sp.setAttribute("data-n", String(n % 99999));
        b.appendChild(sp);
        frag.appendChild(b);
      }
      field.appendChild(frag);
      made += batch;
      if (onProgress) onProgress(made / count);
      if (made % 8000 === 0) await breathe();   // 進捗を描かせるために息継ぎ
    }
    S.bricks += count;
  }

  // ================================================================ 手口 2: CSSセレクタ
  async function addCss(rules, onProgress) {
    var props = [
      "box-shadow:%A%px %B%px %C%px rgba(%R%,%G%,%B2%,.35)",
      "background-image:linear-gradient(%D%deg,rgb(%R%,%G%,%B2%),rgb(%B2%,%R%,%G%))",
      "border-radius:%A%px %B%px %C%px %A%px",
      "text-shadow:%A%px %B%px %C%px rgba(%R%,%G%,%B2%,.6)",
      "filter:hue-rotate(%D%deg)",
      "outline:%B%px dotted rgb(%R%,%G%,%B2%)"
    ];
    var out = [], r = 0;
    while (r < rules) {
      var end = Math.min(r + 25000, rules);
      for (; r < end; r++) {
        var a = (r % 39) + 1, b = (r % 37) + 1, c = (r % 59) + 1,
            d = r % 360, R = r % 256, G = (r * 7) % 256, B2 = (r * 13) % 256;
        var decl = props[r % props.length]
          .replace(/%A%/g, a).replace(/%B2%/g, B2).replace(/%B%/g, b)
          .replace(/%C%/g, c).replace(/%D%/g, d)
          .replace(/%R%/g, R).replace(/%G%/g, G);
        out.push(".g" + (r % 4096) + " .heavy-" + (r % 9999) +
                 ">span[data-n=\"" + (r % 99999) + "\"]:not(.abe-" + (r % 999) + "){" +
                 decl + "}");
      }
      if (onProgress) onProgress(r / rules);
      await breathe();
    }
    var text = out.join("\n");
    var st = document.createElement("style");
    st.className = "generated-heavy";
    st.textContent = text;
    document.head.appendChild(st);
    S.cssRules += rules;
    METER.addBytes(text.length);
  }

  // ================================================================ 手口 3/4/5: 視覚系
  function setShadow(on) { S.shadow = on; document.body.classList.toggle("fx-shadow", on); }
  function setBlur(on) { S.blur = on; document.body.classList.toggle("fx-blur", on); }

  var layoutRaf = 0;
  function setLayoutThrash(on) {
    S.layout = on;
    if (on) {
      var loop = function () {
        if (!S.layout || S.dead) return;
        var els = field ? field.children : [];
        var sink = 0;
        // 全ノードは多すぎるので先頭 3000 個で強制同期レイアウトを起こす
        var lim = Math.min(els.length, 3000);
        for (var i = 0; i < lim; i++) {
          els[i].style.marginTop = (i % 3) + "px";  // 書き込み → レイアウト無効化
          sink += els[i].offsetHeight;              // 読み出し → 再計算を強制
        }
        S.sink = sink;
        layoutRaf = requestAnimationFrame(loop);
      };
      layoutRaf = requestAnimationFrame(loop);
    } else {
      cancelAnimationFrame(layoutRaf);
    }
  }

  // ================================================================ 手口 6: レイトレ (主スレッド)
  var rayRaf = 0, rayT = 0;
  function setRay(on, scale) {
    S.ray = on; S.rayScale = scale || 1;
    if (!canvas) return;
    if (!on) { cancelAnimationFrame(rayRaf); return; }
    canvas.width = 320 * S.rayScale;
    canvas.height = 240 * S.rayScale;

    var ctx = canvas.getContext("2d");
    var W = canvas.width, H = canvas.height;
    var img = ctx.createImageData(W, H);
    var spheres = [
      { x: 0, y: 0, z: -3, r: 1.0, cr: 1.0, cg: 0.3, cb: 0.3, refl: 0.55 },
      { x: 1.9, y: 0.3, z: -4.2, r: 1.1, cr: 0.3, cg: 0.9, cb: 0.5, refl: 0.65 },
      { x: -2.0, y: -0.2, z: -3.6, r: 0.9, cr: 0.4, cg: 0.5, cb: 1.0, refl: 0.75 }
    ];
    function trace(ox, oy, oz, dx, dy, dz, depth, out) {
      var best = -1, bt = 1e9, s, sp, ex, ey, ez, bq, cq, disc, t;
      for (s = 0; s < spheres.length; s++) {
        sp = spheres[s];
        ex = ox - sp.x; ey = oy - sp.y; ez = oz - sp.z;
        bq = 2 * (dx * ex + dy * ey + dz * ez);
        cq = ex * ex + ey * ey + ez * ez - sp.r * sp.r;
        disc = bq * bq - 4 * cq;
        if (disc > 0) { t = (-bq - Math.sqrt(disc)) / 2; if (t > 0.001 && t < bt) { bt = t; best = s; } }
      }
      var tp = (dy < -1e-6) ? (-1.2 - oy) / dy : -1;
      if (tp > 0.001 && tp < bt) {
        var px = ox + dx * tp, pz = oz + dz * tp;
        var chk = ((Math.floor(px) + Math.floor(pz)) & 1) ? 0.85 : 0.2;
        out[0] = chk; out[1] = chk; out[2] = chk * 0.95;
        if (depth > 0) {
          var r2 = [0, 0, 0];
          trace(px, -1.2, pz, dx, -dy, dz, depth - 1, r2);
          out[0] = out[0] * 0.75 + r2[0] * 0.25;
          out[1] = out[1] * 0.75 + r2[1] * 0.25;
          out[2] = out[2] * 0.75 + r2[2] * 0.25;
        }
        return;
      }
      if (best < 0) { out[0] = 0.05; out[1] = 0.06; out[2] = 0.12; return; }
      var o = spheres[best];
      var hx = ox + dx * bt, hy = oy + dy * bt, hz = oz + dz * bt;
      var nx = (hx - o.x) / o.r, ny = (hy - o.y) / o.r, nz = (hz - o.z) / o.r;
      var diff = Math.max(0.08, nx * 0.577 + ny * 0.577 + nz * 0.577);
      out[0] = o.cr * diff; out[1] = o.cg * diff; out[2] = o.cb * diff;
      if (depth > 0 && o.refl > 0) {
        var dot = dx * nx + dy * ny + dz * nz;
        var rx = dx - 2 * dot * nx, ry = dy - 2 * dot * ny, rz = dz - 2 * dot * nz;
        var rr = [0, 0, 0];
        trace(hx + nx * 0.002, hy + ny * 0.002, hz + nz * 0.002, rx, ry, rz, depth - 1, rr);
        out[0] = out[0] * (1 - o.refl) + rr[0] * o.refl;
        out[1] = out[1] * (1 - o.refl) + rr[1] * o.refl;
        out[2] = out[2] * (1 - o.refl) + rr[2] * o.refl;
      }
    }
    var col = [0, 0, 0], acc = [0, 0, 0];
    var loop = function () {
      if (!S.ray || S.dead) return;
      rayT += 0.02;
      spheres[0].x = Math.sin(rayT) * 1.1;
      spheres[1].y = 0.3 + Math.sin(rayT * 1.3) * 0.6;
      spheres[2].z = -3.6 + Math.cos(rayT * 0.8) * 0.9;
      var data = img.data, k = 0, x, y, sx, sy, u, v, len;
      for (y = 0; y < H; y++) {
        for (x = 0; x < W; x++) {
          acc[0] = acc[1] = acc[2] = 0;
          for (sy = 0; sy < 2; sy++) {
            for (sx = 0; sx < 2; sx++) {
              u = ((x + sx * 0.5) / W - 0.5) * 2 * (W / H);
              v = -((y + sy * 0.5) / H - 0.5) * 2;
              len = Math.sqrt(u * u + v * v + 1);
              trace(0, 0, 0, u / len, v / len, -1 / len, 3, col);
              acc[0] += col[0]; acc[1] += col[1]; acc[2] += col[2];
            }
          }
          data[k++] = Math.min(255, acc[0] * 63.75);
          data[k++] = Math.min(255, acc[1] * 63.75);
          data[k++] = Math.min(255, acc[2] * 63.75);
          data[k++] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);
      rayRaf = requestAnimationFrame(loop);
    };
    rayRaf = requestAnimationFrame(loop);
  }

  // ================================================================ 手口 7: 解放しないメモリ
  function eatMemory(mb) {
    try {
      var chunk = new Float64Array((mb * 1024 * 1024) / 8);
      for (var i = 0; i < chunk.length; i += 512) chunk[i] = Math.random();
      S.ballast.push(chunk);
      S.memBytes += chunk.byteLength;
      return true;
    } catch (e) { return false; }
  }

  // ================================================================ 手口 8: 圧縮不能画像
  async function addNoiseImage(size) {
    size = size || 1024;
    var c = document.createElement("canvas");
    c.width = c.height = size;
    var ctx = c.getContext("2d");
    var im = ctx.createImageData(size, size);
    var d = im.data;
    for (var i = 0; i < d.length; i += 4) {
      d[i] = Math.random() * 256; d[i + 1] = Math.random() * 256;
      d[i + 2] = Math.random() * 256; d[i + 3] = 255;
    }
    ctx.putImageData(im, 0, 0);
    var url = c.toDataURL("image/png");
    var el = document.createElement("img");
    el.src = url; el.alt = ""; el.decoding = "sync";
    if (gallery) gallery.appendChild(el);
    S.images++;
    METER.addBytes(url.length);
  }

  // ================================================================ 手口 9: 巨大JSON
  async function parseBallast() {
    var text = null;
    try {
      var res = await fetch("assets/ballast.json?bust=" + Date.now());
      if (res.ok) text = await res.text();
    } catch (e) { /* file:// では取れない */ }
    if (text === null) {
      var rows = [];
      for (var i = 0; i < 40000; i++) {
        rows.push('{"id":' + i + ',"v":[' +
          Array.from({ length: 16 }, function (_, j) { return (Math.sin(i * j) + 1).toFixed(12); }).join(",") + ']}');
      }
      text = '{"rows":[' + rows.join(",") + ']}';
    }
    S.parsed = JSON.parse(text);   // 参照を握って解放させない
    METER.addBytes(text.length);
  }

  // ================================================================ 手口 11: 主スレッドを実際に止める
  // 最適化で消されない本物の計算。ロード中の「固まる時間」はここで作る。
  // 指定ミリ秒ぶん、UIスレッドを一切返さない。
  function blockCPU(ms) {
    var end = performance.now() + ms;
    var h = 0x811c9dc5, i = 0;
    while (performance.now() < end) {
      // FNV風のハッシュを回し続ける。結果を S に残すのでJITに消されない。
      for (var k = 0; k < 200000; k++) {
        h ^= (i++ & 0xff);
        h = (h * 16777619) >>> 0;
        h ^= h >>> 13;
      }
    }
    S.hash = h;
    return h;
  }

  // ================================================================ 手口 12: 実ネットワーク負荷
  // 同梱のノイズ画像を、毎回違うクエリで何度も取り直す。
  // 圧縮が効かないので、そのままの重さが回線とデコーダに乗る。
  async function loadRemoteImages(times, onProgress) {
    var srcs = ["assets/noise-00.png", "assets/noise-01.png",
                "assets/noise-02.png", "assets/noise-03.png"];
    for (var i = 0; i < times; i++) {
      var src = srcs[i % srcs.length] + "?bust=" + i + "_" + Date.now();
      await new Promise(function (resolve) {
        var im = new Image();
        im.decoding = "sync";
        im.onload = function () {
          if (gallery) gallery.appendChild(im);
          METER.addBytes(2882468);   // 1枚あたりの実サイズ
          resolve();
        };
        im.onerror = function () { resolve(); };   // 無い環境でも進む
        im.src = src;
      });
      if (onProgress) onProgress((i + 1) / times);
      if (i % 3 === 0) await breathe();
    }
  }

  // ================================================================ 手口 10: 追加iframe (非再帰)
  function addFrames(count, bricks) {
    if (!framesBox) return;
    for (var i = 0; i < count; i++) {
      var f = document.createElement("iframe");
      f.loading = "eager";
      f.src = location.pathname + "?d=0&b=" + (bricks || 8000);
      framesBox.appendChild(f);
    }
    S.frames += count;
  }

  // ================================================================ 進捗表示
  var t0 = performance.now();
  var bootPct = $("boot-pct"), bootBar = $("boot-bar"), bootPhase = $("boot-phase"),
      sBytes = $("s-bytes"), sNodes = $("s-nodes"), sSel = $("s-sel"),
      sMem = $("s-mem"), sTime = $("s-time");

  function progress(pct, phase) {
    pct = Math.max(0, Math.min(100, pct));
    if (bootPct) bootPct.textContent = Math.round(pct);
    if (bootBar) bootBar.style.width = pct.toFixed(1) + "%";
    if (phase && bootPhase) bootPhase.textContent = phase;
    // 計器の更新は失敗しても進行を止めない
    if (sBytes) sBytes.textContent = safe(function () { return METER.human(METER.bytes()); }, "-");
    if (sNodes) sNodes.textContent = safe(function () { return METER.num(METER.nodes()); }, "-");
    if (sSel) sSel.textContent = safe(function () { return METER.num(METER.selectors()); }, "-");
    if (sMem) sMem.textContent = safe(function () { return METER.human(S.memBytes); }, "-");
    if (sTime) sTime.textContent = ((performance.now() - t0) / 1000).toFixed(1) + " 秒";
  }

  // 進捗の配分 (合計 100)。DOM構築がいちばん長い。
  function span(from, to) { return function (f) { progress(from + (to - from) * f); }; }

  // ================================================================ 起動シーケンス
  async function boot() {
    // --- 1. 起動直後にいきなり主スレッドを止める --------------------
    progress(1, "巨大スタイルシートを評価しています…");
    await breathe();
    blockCPU(CFG.block);
    progress(4, "初期化しています…");
    await breathe();

    // --- 2. CSSセレクタ生成 ---------------------------------------
    progress(5, "CSSセレクタを生成しています…");
    await addCss(CFG.css, span(5, 18));
    blockCPU(CFG.block);

    // --- 3. 視覚エフェクト起動 -------------------------------------
    progress(19, "視覚エフェクトを起動しています…");
    setShadow(true); setBlur(true); setRay(true, CFG.ray);
    await breathe();

    // --- 4. 実ネットワーク負荷 (圧縮の効かない画像を何度も取り直す) --
    progress(21, "圧縮できない画像をダウンロードしています…");
    await loadRemoteImages(CFG.net, span(21, 38));

    // --- 5. DOMノード (最大の関門) ---------------------------------
    progress(38, "DOMノードを並べています… (ここが最大の関門)");
    await addBricks(CFG.bricks, span(38, 64));

    // --- 6. 強制同期レイアウト -------------------------------------
    progress(64, "強制同期レイアウトを開始しています…");
    setLayoutThrash(true);
    await breathe();
    blockCPU(CFG.block);

    // --- 7. 画像をその場で生成 -------------------------------------
    progress(68, "圧縮できない画像を生成しています…");
    for (var i = 0; i < CFG.img; i++) {
      await addNoiseImage(1024);
      progress(68 + (8 * (i + 1) / CFG.img));
    }

    // --- 8. 巨大JSON -----------------------------------------------
    progress(76, "巨大JSONをパースしています…");
    await parseBallast();
    blockCPU(CFG.block);

    // --- 9. メモリ -------------------------------------------------
    progress(82, "メモリを確保しています…");
    var got = 0;
    while (got < CFG.mem) {
      if (!eatMemory(256)) break;
      got += 256;
      progress(82 + (8 * got / CFG.mem));
    }

    // --- 10. 入れ子ページ ------------------------------------------
    if (CFG.frames > 0) {
      progress(90, "入れ子のページを展開しています…");
      addFrames(CFG.frames, TEST ? 1000 : 8000);
      await breathe();
    }

    // --- 11. 最後の一撃 --------------------------------------------
    progress(94, "全ノードのスタイルを再解決しています…");
    // 巨大セレクタ群 × 全ノードのスタイル解決を、もう一度まるごと走らせる
    document.body.classList.add("reflow-bomb");
    void document.body.offsetHeight;
    await breathe();
    document.body.classList.remove("reflow-bomb");
    void document.body.offsetHeight;
    await breathe();

    progress(97, "最終レイアウトを確定しています…");
    blockCPU(CFG.block * 2);
    await breathe();

    progress(100, "開ききりました。");
    S.final = snapshot();     // 数値をここで確定 (celebrate 側の失敗に依存しない)
    await breathe();
    celebrate();
  }

  // 例外が出ても他のフィールドを巻き込まないための安全評価。
  function safe(fn, fallback) {
    try { var v = fn(); return (v === undefined || v === null) ? fallback : v; }
    catch (e) { return fallback; }
  }

  // 100%到達時の最終数値をまとめて確定する。1項目が失敗しても他は残る。
  function snapshot() {
    return {
      bytes: safe(function () { return METER.human(METER.bytes()); }, "計測不可"),
      nodes: safe(function () { return METER.num(METER.nodes()); }, "計測不可"),
      sel: safe(function () { return METER.num(METER.selectors()); }, "計測不可"),
      mem: safe(function () { return METER.human(S.memBytes); }, "計測不可"),
      freeze: safe(function () {
        var f = Math.max(maxBlock, (METER.peakFrame ? METER.peakFrame() : 0));
        return Math.round(f) + " ms";
      }, "計測不可"),
      time: ((performance.now() - t0) / 1000).toFixed(1) + " 秒",
      ratio: safe(function () { return METER.num(METER.bytes() / (27 * 1024)); }, "たくさん")
    };
  }

  // ================================================================ 祝福 (クラッカー)
  function celebrate() {
    // 背景で回っている重い処理を止めて、祝福を滑らかに見せる。
    // DOMやメモリはそのまま握っているので「積んだ重量」は消えない。
    S.layout = false; S.ray = false;
    cancelAnimationFrame(layoutRaf); cancelAnimationFrame(rayRaf);
    document.body.classList.remove("fx-blur");

    var bootEl = $("boot");
    if (bootEl) bootEl.hidden = true;

    var cel = $("celebrate");
    if (!cel) return;
    cel.hidden = false;

    var f = S.final || snapshot();
    var set = function (id, v) { var e = $(id); if (e) e.textContent = v; };
    set("c-bytes", f.bytes);
    set("c-nodes", f.nodes);
    set("c-sel", f.sel);
    set("c-mem", f.mem);
    set("c-frame", f.freeze);
    set("c-time", f.time);
    set("c-ratio", f.ratio);

    try { fireConfetti(); } catch (e) { /* 紙吹雪が出なくても祝福は成立する */ }
  }

  // 自前のクラッカー。外部ライブラリなし。
  function fireConfetti() {
    var cv = $("confetti");
    if (!cv) return;
    var ctx = cv.getContext("2d");
    function resize() {
      cv.width = cv.clientWidth || window.innerWidth || document.documentElement.clientWidth || 800;
      cv.height = cv.clientHeight || window.innerHeight || document.documentElement.clientHeight || 600;
    }
    resize();
    window.addEventListener("resize", resize);

    var colors = ["#ff4d6d", "#ffd166", "#06d6a0", "#4d96ff", "#c77dff", "#ff9f1c", "#ffffff"];
    var P = [];
    function burst(x, y, n, spread, power) {
      for (var i = 0; i < n; i++) {
        var a = spread.base + (Math.random() - 0.5) * spread.arc;
        var sp = power * (0.5 + Math.random());
        P.push({
          x: x, y: y,
          vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
          g: 0.12 + Math.random() * 0.06,
          w: 6 + Math.random() * 8, h: 8 + Math.random() * 10,
          rot: Math.random() * 6.28, vr: (Math.random() - 0.5) * 0.4,
          col: colors[(Math.random() * colors.length) | 0],
          life: 1
        });
      }
    }
    // 左下と右下から打ち上げ + 上部からの追い打ち
    function volley() {
      burst(0, cv.height, 120, { base: -Math.PI / 3, arc: 0.9 }, 14);
      burst(cv.width, cv.height, 120, { base: -2 * Math.PI / 3, arc: 0.9 }, 14);
      burst(cv.width / 2, -10, 80, { base: Math.PI / 2, arc: 1.6 }, 8);
    }
    volley();
    var volleys = 1;
    var iv = setInterval(function () {
      if (volleys++ < 4) volley(); else clearInterval(iv);
    }, 700);

    var running = true;
    function frame() {
      if (!running) return;
      ctx.clearRect(0, 0, cv.width, cv.height);
      for (var i = P.length - 1; i >= 0; i--) {
        var p = P[i];
        p.vy += p.g; p.x += p.vx; p.y += p.vy; p.rot += p.vr;
        p.vx *= 0.99;
        if (p.y > cv.height + 40) { p.life -= 0.04; }
        ctx.save();
        ctx.translate(p.x, p.y); ctx.rotate(p.rot);
        ctx.globalAlpha = Math.max(0, p.life);
        ctx.fillStyle = p.col;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
        if (p.life <= 0) P.splice(i, 1);
      }
      if (P.length > 0 || volleys <= 4) requestAnimationFrame(frame);
      else running = false;
    }
    requestAnimationFrame(frame);
  }

  // ================================================================ 起動
  if (!IS_CHILD) {
    // 進捗を回し始める (計器の更新)
    var ivStat = setInterval(function () {
      if (sTime) sTime.textContent = ((performance.now() - t0) / 1000).toFixed(1) + " 秒";
    }, 200);

    window.addEventListener("load", function () {
      setTimeout(function () {
        boot().then(function () { clearInterval(ivStat); })
              .catch(function (e) {
                clearInterval(ivStat);
                if (bootPhase) bootPhase.textContent = "エラー: " + (e && e.message);
              });
      }, 200);
    });

    // 逃げ道: Esc で軽くする (固まって困ったとき用)
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape") {
        S.dead = true; S.layout = false; S.ray = false;
        cancelAnimationFrame(layoutRaf); cancelAnimationFrame(rayRaf);
        location.href = "https://abehiroshi.la.coocan.jp/";
      }
    });
  } else {
    // ---------------------------------------------------------- 子iframe
    var b = parseInt(params.get("b") || "8000", 10);
    (async function () {
      setShadow(true); setBlur(true);
      await addBricks(b);
    })();
  }

  window.HEAVY = { state: S, boot: boot, celebrate: celebrate };
})();
