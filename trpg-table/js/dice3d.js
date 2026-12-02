/* =========================================================
   dice3d.js —— 3D 骰子动画（只负责"演"，不负责算）。

   点数永远由 dice.js 先算好，这里拿到结果后，让立体骰子
   翻滚一阵，最后停在那个数字朝向屏幕。所以动画和真正的
   结果永远一致；关掉动画也不影响任何判定。

   App.dice3d.play([{ sides: 20, value: 17 }], { caption, tone })
     → 返回一个 Promise，骰子落定时完成。
   App.dice3d.enabled()  这台设备能不能用、玩家有没有打开
   支持 d4 d6 d8 d10 d12 d20，d100 用两颗 d10（十位 + 个位）。
   用到的 3D 库：js/vendor/three.min.js（Three.js r149，MIT 协议）。
   ========================================================= */
(function (App) {
  const T = window.THREE;
  const SUPPORTED = [4, 6, 8, 10, 12, 20];
  const MAX_SHOWN = 10;          // 一次最多演 10 颗，更多的只在文字里显示
  const ROLL_MS = 1350;          // 单颗骰子翻滚时长
  const STAGGER_MS = 70;         // 每颗骰子之间错开一点，看起来是一把撒出去的
  const HOLD_MS = 1100;          // 落定后停留多久再淡出
  const BODY = "#0b1030";        // 骰身：深夜蓝

  /* ---------- 小工具 ---------- */
  const V = (x, y, z) => new T.Vector3(x, y, z);
  const rnd = (a, b) => a + Math.random() * (b - a);
  const cssVar = (name, fallback) =>
    (getComputedStyle(document.documentElement).getPropertyValue(name) || "").trim() || fallback;
  const reducedMotion = () => window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* =========================================================
     ① 形状：把每种骰子拆成一个个"面"（多边形）
     ========================================================= */
  function orderPolygon(pts) {
    const c = pts.reduce((a, p) => a.add(p), V(0, 0, 0)).multiplyScalar(1 / pts.length);
    let n = new T.Vector3().crossVectors(pts[1].clone().sub(pts[0]), pts[2].clone().sub(pts[0])).normalize();
    if (n.dot(c) < 0) n.negate();                       // 法线朝外
    const u = pts[0].clone().sub(c).normalize();
    const w = new T.Vector3().crossVectors(n, u);
    pts.sort((a, b) => {
      const pa = a.clone().sub(c), pb = b.clone().sub(c);
      return Math.atan2(pa.dot(w), pa.dot(u)) - Math.atan2(pb.dot(w), pb.dot(u));
    });
    return { pts, c, n };
  }

  /* Three.js 自带的多面体是一堆三角形，按朝向把同一个面的三角形合起来 */
  function facesFromGeometry(geo) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    const pos = g.attributes.position;
    const groups = new Map();
    for (let i = 0; i < pos.count; i += 3) {
      const a = V(pos.getX(i), pos.getY(i), pos.getZ(i));
      const b = V(pos.getX(i + 1), pos.getY(i + 1), pos.getZ(i + 1));
      const c = V(pos.getX(i + 2), pos.getY(i + 2), pos.getZ(i + 2));
      const n = new T.Vector3().crossVectors(b.clone().sub(a), c.clone().sub(a)).normalize();
      const key = [n.x, n.y, n.z].map((v) => Math.round(v * 50)).join(","); // String(-0) 也是 "0"，不会把同一面拆开
      if (!groups.has(key)) groups.set(key, []);
      const list = groups.get(key);
      [a, b, c].forEach((p) => { if (!list.some((q) => q.distanceTo(p) < 1e-4)) list.push(p); });
    }
    return [...groups.values()].map(orderPolygon);
  }

  /* d10：五角偏方面体，10 个风筝形的面 */
  function d10Faces() {
    const c36 = Math.cos(Math.PI / 5);
    const t = (1 - c36) / (1 + c36);                    // 让每个风筝面刚好是平的
    const ring = [];
    for (let i = 0; i < 10; i++) {
      const a = (i * Math.PI) / 5;
      ring.push(V(Math.cos(a), Math.sin(a), i % 2 === 0 ? t : -t));
    }
    const top = V(0, 0, 1), bot = V(0, 0, -1), faces = [];
    for (let i = 0; i < 10; i += 2) faces.push(orderPolygon([top.clone(), ring[i].clone(), ring[i + 1].clone(), ring[(i + 2) % 10].clone()]));
    for (let i = 1; i < 10; i += 2) faces.push(orderPolygon([bot.clone(), ring[i].clone(), ring[(i + 1) % 10].clone(), ring[(i + 2) % 10].clone()]));
    return faces;
  }

  const SIZE = { 4: 1.25, 6: 1.0, 8: 1.1, 10: 1.05, 12: 1.08, 20: 1.12 }; // 外接球半径，让不同骰子看起来差不多大

  function rawFaces(sides) {
    switch (sides) {
      case 4: return facesFromGeometry(new T.TetrahedronGeometry(1));
      case 6: return facesFromGeometry(new T.BoxGeometry(1, 1, 1));
      case 8: return facesFromGeometry(new T.OctahedronGeometry(1));
      case 10: return d10Faces();
      case 12: return facesFromGeometry(new T.DodecahedronGeometry(1));
      case 20: return facesFromGeometry(new T.IcosahedronGeometry(1));
    }
  }

  /* 给每个面编号：相对的两面加起来 = 面数 + 1（真骰子也是这么排的） */
  function numberFaces(faces) {
    const n = faces.length, nums = new Array(n).fill(0);
    let lo = 1, hi = n;
    for (let i = 0; i < n; i++) {
      if (nums[i]) continue;
      nums[i] = lo++;
      const j = faces.findIndex((f, k) => !nums[k] && f.n.dot(faces[i].n) < -0.99);
      if (j >= 0) nums[j] = hi--;
    }
    return nums;
  }

  /* 每个面上文字的"上方"：三角形/五边形朝一个顶点，正方形朝一条边，风筝朝尖头 */
  function faceFrame(f, sides) {
    let upPt;
    if (sides === 6) upPt = f.pts[0].clone().add(f.pts[1]).multiplyScalar(0.5);
    else upPt = f.pts.reduce((best, p) => (p.distanceTo(f.c) > best.distanceTo(f.c) + 1e-6 ? p : best), f.pts[0]);
    const up = upPt.clone().sub(f.c).projectOnPlane(f.n).normalize();
    const right = new T.Vector3().crossVectors(up, f.n).normalize();
    // 面上每个顶点在"面坐标"里的位置，缩放到 0~1 方便画贴图
    const local = f.pts.map((p) => { const d = p.clone().sub(f.c); return [d.dot(right), d.dot(up)]; });
    const s = Math.max(...local.map(([x, y]) => Math.max(Math.abs(x), Math.abs(y)))) * 1.02;
    const uv = local.map(([x, y]) => [0.5 + x / (2 * s), 0.5 + y / (2 * s)]);
    // 中心到最近一条边的距离（0~0.5），决定数字能写多大
    let inr = 1;
    for (let i = 0; i < uv.length; i++) {
      const [ax, ay] = uv[i], [bx, by] = uv[(i + 1) % uv.length];
      const ex = bx - ax, ey = by - ay;
      const dist = Math.abs((0.5 - ax) * ey - (0.5 - ay) * ex) / Math.hypot(ex, ey);
      inr = Math.min(inr, dist);
    }
    return { up, right, uv, inr };
  }

  const shapeCache = {};
  function shape(sides) {
    if (shapeCache[sides]) return shapeCache[sides];
    const faces = rawFaces(sides);
    const R = Math.max(...faces.flatMap((f) => f.pts.map((p) => p.length())));
    const k = SIZE[sides] / R;
    faces.forEach((f) => { f.pts.forEach((p) => p.multiplyScalar(k)); f.c.multiplyScalar(k); });
    const nums = numberFaces(faces);
    faces.forEach((f, i) => { f.value = nums[i]; Object.assign(f, faceFrame(f, sides)); });

    // 拼成一个网格：每个面是一组（group），各用自己的贴图
    const positions = [], normals = [], uvs = [];
    const geo = new T.BufferGeometry();
    let start = 0;
    faces.forEach((f, i) => {
      for (let j = 1; j < f.pts.length - 1; j++) {
        [0, j, j + 1].forEach((idx) => {
          const p = f.pts[idx];
          positions.push(p.x, p.y, p.z);
          normals.push(f.n.x, f.n.y, f.n.z);
          uvs.push(f.uv[idx][0], f.uv[idx][1]);
        });
      }
      const count = (f.pts.length - 2) * 3;
      geo.addGroup(start, count, i);
      start += count;
    });
    geo.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
    geo.setAttribute("normal", new T.Float32BufferAttribute(normals, 3));
    geo.setAttribute("uv", new T.Float32BufferAttribute(uvs, 2));
    const edges = new T.EdgesGeometry(geo, 10);
    return (shapeCache[sides] = { faces, geo, edges });
  }

  /* =========================================================
     ② 贴图：每个面画一张小图——深蓝底、金色细框、金色数字
     ========================================================= */
  const TEX = 256;
  const texCache = {};
  function faceMaterials(sides, labelOf, accent) {
    const sh = shape(sides);
    return sh.faces.map((f) => {
      const label = labelOf(f.value);
      const key = `${sides}|${sh.faces.indexOf(f)}|${label}|${accent}`;
      if (!texCache[key]) texCache[key] = drawFace(f, label, accent);
      const { map, glow } = texCache[key];
      return new T.MeshStandardMaterial({
        map, emissive: 0xffffff, emissiveMap: glow, emissiveIntensity: 0.95,
        metalness: 0.35, roughness: 0.42, transparent: true, flatShading: true
      });
    });
  }

  function drawFace(f, label, accent) {
    const mk = () => { const c = document.createElement("canvas"); c.width = c.height = TEX; return c; };
    const cv = mk(), gl = mk();
    const ctx = cv.getContext("2d"), gtx = gl.getContext("2d");
    const P = f.uv.map(([u, v]) => [u * TEX, (1 - v) * TEX]);
    const cx = TEX / 2, cy = TEX / 2;
    const path = (c, inset) => {
      c.beginPath();
      P.forEach(([x, y], i) => {
        const px = cx + (x - cx) * inset, py = cy + (y - cy) * inset;
        i ? c.lineTo(px, py) : c.moveTo(px, py);
      });
      c.closePath();
    };

    // 底色：中心略亮的深蓝
    const grd = ctx.createRadialGradient(cx, cy * 0.8, 4, cx, cy, TEX * 0.6);
    grd.addColorStop(0, "#1c2458"); grd.addColorStop(1, BODY);
    ctx.fillStyle = grd; ctx.fillRect(0, 0, TEX, TEX);
    gtx.fillStyle = "#000"; gtx.fillRect(0, 0, TEX, TEX);

    // 内框细线（构成主义的"线框感"）
    [ctx, gtx].forEach((c, i) => {
      c.strokeStyle = accent; c.globalAlpha = i ? 0.35 : 0.5; c.lineWidth = 2;
      path(c, 0.8); c.stroke(); c.globalAlpha = 1;
    });

    // 数字
    let size = f.inr * TEX * 1.25;
    ctx.font = `700 ${size}px "DIN Alternate","Bahnschrift","Roboto Condensed","Arial Narrow",sans-serif`;
    const maxW = f.inr * TEX * 1.55;
    const w = ctx.measureText(label).width;
    if (w > maxW) size *= maxW / w;
    const font = `700 ${size}px "DIN Alternate","Bahnschrift","Roboto Condensed","Arial Narrow",sans-serif`;
    [ctx, gtx].forEach((c) => {
      c.font = font; c.fillStyle = accent; c.textAlign = "center"; c.textBaseline = "middle";
      c.fillText(label, cx, cy + size * 0.04);
      if (label === "6" || label === "9") {   // 6 和 9 下面加一道，免得分不清
        c.fillRect(cx - size * 0.2, cy + size * 0.42, size * 0.4, Math.max(2, size * 0.06));
      }
    });

    const map = new T.CanvasTexture(cv), glow = new T.CanvasTexture(gl);
    [map, glow].forEach((t) => { t.anisotropy = 4; });
    if ("colorSpace" in map) map.colorSpace = "srgb"; else map.encoding = T.sRGBEncoding;
    return { map, glow };
  }

  /* 一颗骰子的模型 */
  function makeDie(sides, labelOf, accent) {
    const sh = shape(sides);
    const mats = faceMaterials(sides, labelOf, accent);
    const mesh = new T.Mesh(sh.geo, mats);
    const line = new T.LineSegments(sh.edges, new T.LineBasicMaterial({ color: accent, transparent: true, opacity: 0.95 }));
    mesh.add(line);
    mesh.userData = { sides, mats, line };
    return mesh;
  }

  /* 让"值为 value 的面"朝向镜头、数字正着放的旋转 */
  function targetQuat(sides, value, twist) {
    const f = shape(sides).faces.find((x) => x.value === value) || shape(sides).faces[0];
    const q1 = new T.Quaternion().setFromUnitVectors(f.n.clone(), V(0, 0, 1));
    const up1 = f.up.clone().applyQuaternion(q1);
    const ang = Math.atan2(up1.x, up1.y);                 // 把文字的"上"转到屏幕上方
    const q2 = new T.Quaternion().setFromAxisAngle(V(0, 0, 1), ang + twist);
    return q2.multiply(q1);
  }

  /* =========================================================
     ③ 舞台：全屏透明画布 + 落定后的星点迸发
     ========================================================= */
  let renderer = null, scene, camera, overlay, caption, available = null;
  let current = null;   // 正在播放的这一把

  function setup() {
    if (available !== null) return available;
    try {
      if (!T) throw new Error("no three");
      overlay = document.createElement("div");
      overlay.id = "dice3d-overlay";
      overlay.className = "dice3d-overlay";
      overlay.setAttribute("aria-hidden", "true");
      overlay.innerHTML = `<div class="dice3d-caption" id="dice3d-caption"></div><div class="dice3d-hint">点一下跳过</div>`;
      renderer = new T.WebGLRenderer({ antialias: true, alpha: true });
      renderer.setClearColor(0x000000, 0);
      if ("outputColorSpace" in renderer) renderer.outputColorSpace = "srgb"; else renderer.outputEncoding = T.sRGBEncoding;
      overlay.prepend(renderer.domElement);
      document.body.appendChild(overlay);
      caption = overlay.querySelector("#dice3d-caption");

      scene = new T.Scene();
      camera = new T.PerspectiveCamera(34, 1, 0.1, 100);
      camera.position.set(0, -1.2, 20);
      camera.lookAt(0, 0, 0);
      scene.add(new T.AmbientLight(0x8090c0, 0.75));
      const key = new T.DirectionalLight(0xffffff, 1.15); key.position.set(4, 6, 12); scene.add(key);
      const rim = new T.DirectionalLight(0x9db8ff, 0.5); rim.position.set(-6, -4, 6); scene.add(rim);

      overlay.addEventListener("pointerdown", () => current && current.skip());
      window.addEventListener("resize", resize);
      available = true;
    } catch (e) {
      available = false;
    }
    return available;
  }

  function resize() {
    if (!renderer) return;
    const w = window.innerWidth, h = window.innerHeight;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  /* 镜头在桌面高度（z=0）能看到多宽多高 */
  function viewSize() {
    const h = 2 * camera.position.z * Math.tan((camera.fov * Math.PI) / 360);
    return { w: h * camera.aspect, h };
  }

  /* 小圆点贴图，给星点用 */
  let dotTex = null;
  function dot() {
    if (dotTex) return dotTex;
    const c = document.createElement("canvas"); c.width = c.height = 64;
    const x = c.getContext("2d");
    const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, "rgba(255,255,255,1)"); g.addColorStop(0.25, "rgba(255,255,255,.85)"); g.addColorStop(1, "rgba(255,255,255,0)");
    x.fillStyle = g; x.fillRect(0, 0, 64, 64);
    return (dotTex = new T.CanvasTexture(c));
  }

  /* 落定瞬间：一圈星点向外散开 + 一道细环扩散 */
  function makeBurst(at, color, size) {
    const group = new T.Group();
    group.position.copy(at);
    group.scale.setScalar(size);
    const N = 36, dirs = [], pos = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2 + rnd(-0.08, 0.08);
      dirs.push([Math.cos(a), Math.sin(a), rnd(0.7, 1.35)]);
    }
    const geo = new T.BufferGeometry();
    geo.setAttribute("position", new T.BufferAttribute(pos, 3));
    const pts = new T.Points(geo, new T.PointsMaterial({
      color, size: 0.32, map: dot(), transparent: true, depthWrite: false, blending: T.AdditiveBlending
    }));
    const ring = new T.Mesh(new T.RingGeometry(0.98, 1.0, 72), new T.MeshBasicMaterial({
      color, transparent: true, depthWrite: false, side: T.DoubleSide, blending: T.AdditiveBlending
    }));
    group.add(pts, ring);
    scene.add(group);
    return {
      group,
      update(t) {                    // t: 0~1
        const e = 1 - Math.pow(1 - t, 3);
        for (let i = 0; i < N; i++) {
          const r = 1.1 + e * 1.5 * dirs[i][2];
          pos[i * 3] = dirs[i][0] * r; pos[i * 3 + 1] = dirs[i][1] * r; pos[i * 3 + 2] = 0.2;
        }
        geo.attributes.position.needsUpdate = true;
        pts.material.opacity = 1 - t;
        const s = 1.1 + e * 1.3; ring.scale.set(s, s, s);
        ring.material.opacity = 0.8 * (1 - t);
      },
      dispose() { scene.remove(group); geo.dispose(); pts.material.dispose(); ring.geometry.dispose(); ring.material.dispose(); }
    };
  }

  /* 把要演的骰子展开成一颗颗（d100 → 两颗 d10），超出的不演 */
  function expand(list) {
    const out = [];
    list.forEach((d) => {
      if (d.sides === 100) {
        const tens = Math.floor((d.value % 100) / 10), units = d.value % 10;
        out.push({ sides: 10, face: tens || 10, label: (v) => String((v % 10) * 10).padStart(2, "0"), dim: d.dim });
        out.push({ sides: 10, face: units || 10, label: (v) => String(v % 10), dim: d.dim });
      } else if (SUPPORTED.includes(d.sides)) {
        out.push({ sides: d.sides, face: d.value, label: String, dim: d.dim });
      }
    });
    return out.slice(0, MAX_SHOWN);
  }

  /* 落点：排成几行几列，放在画面中间偏上（下面留给结果文字）。
     手机竖屏比较窄，会自动多排几行、把骰子缩小一点。 */
  function layout(n) {
    const { w, h } = viewSize();
    const GAP = 2.7, areaW = w * 0.92, areaH = h * 0.55;
    let best = null;
    for (let cols = 1; cols <= n; cols++) {
      const rows = Math.ceil(n / cols);
      const scale = Math.min(n <= 2 ? 1.45 : 1.2, areaW / (cols * GAP), areaH / (rows * GAP));
      if (!best || scale > best.scale + 1e-6) best = { cols, rows, scale };
    }
    const { cols, rows, scale } = best, gap = GAP * scale, spots = [];
    for (let i = 0; i < n; i++) {
      const r = Math.floor(i / cols), inRow = Math.min(cols, n - r * cols), c = i % cols;
      spots.push(V(
        (c - (inRow - 1) / 2) * gap + rnd(-0.2, 0.2) * scale,
        ((rows - 1) / 2 - r) * gap + h * 0.1 + rnd(-0.15, 0.15) * scale,
        0
      ));
    }
    return { spots, scale };
  }

  /* =========================================================
     ④ 播放一把
     ========================================================= */
  function play(list, opts = {}) {
    if (current) current.end();                      // 上一把还没演完就直接收掉，显示它的结果
    const dice = expand(list || []);
    if (!dice.length || !enabled()) return Promise.resolve();
    resize();

    const accent = cssVar("--accent", "#e9c983");
    const burstColor = opts.tone === "crit" ? cssVar("--good", "#7fe0c0")
      : opts.tone === "fumble" ? cssVar("--bad", "#ff7f7f") : accent;
    const { w, h } = viewSize();
    const { spots, scale: size } = layout(dice.length);

    const items = dice.map((d, i) => {
      const mesh = makeDie(d.sides, d.label, accent);
      const to = spots[i];
      const from = V(to.x * 0.4 + rnd(-w * 0.25, w * 0.25), -h / 2 - 2, 0);
      const axis = V(rnd(-1, 1), rnd(-1, 1), rnd(-0.4, 0.4)).normalize();
      scene.add(mesh);
      return {
        d, mesh, from, to, axis,
        spin: Math.PI * 2 * rnd(2.2, 3.2),
        q: targetQuat(d.sides, d.face, rnd(-0.3, 0.3)),
        size, delay: i * STAGGER_MS, landed: false, burst: null, burstAt: 0
      };
    });

    caption.innerHTML = opts.caption || "";
    caption.className = "dice3d-caption" + (opts.tone ? " " + opts.tone : "");
    overlay.classList.remove("fade");
    overlay.classList.add("show");

    let resolveFn, t0 = performance.now(), settledAt = 0, raf = 0, skipped = false;
    const done = new Promise((r) => { resolveFn = r; });
    const lastLand = (dice.length - 1) * STAGGER_MS + ROLL_MS;
    const qTmp = new T.Quaternion();

    function pose(it, now) {
      const t = Math.min(1, Math.max(0, (now - t0 - it.delay) / ROLL_MS));
      const e = 1 - Math.pow(1 - t, 3);
      const m = it.mesh;
      m.position.lerpVectors(it.from, it.to, e);
      m.position.z = 3.2 * Math.pow(1 - t, 2) * Math.abs(Math.cos(t * Math.PI * 2.5));   // 弹跳
      qTmp.setFromAxisAngle(it.axis, it.spin * (1 - e));
      m.quaternion.copy(qTmp).multiply(it.q);
      const s = t < 0.12 ? 0.55 + (t / 0.12) * 0.45 : 1;
      m.scale.setScalar(s * it.size);
      m.visible = now - t0 >= it.delay || skipped;
      return t;
    }

    function land(it, now) {
      it.landed = true;
      if (it.d.dim) {
        it.mesh.userData.mats.forEach((mt) => { mt.opacity = 0.35; });
        it.mesh.userData.line.material.opacity = 0.3;
      } else {
        it.burst = makeBurst(it.to, burstColor, it.size);
        it.burstAt = now;
      }
    }

    function finish() {
      cancelAnimationFrame(raf);
      overlay.classList.remove("show", "fade");
      items.forEach((it) => {
        scene.remove(it.mesh);
        it.mesh.userData.mats.forEach((mt) => mt.dispose());
        it.mesh.userData.line.material.dispose();
        if (it.burst) it.burst.dispose();
      });
      renderer.render(scene, camera);
      if (current === handle) current = null;
    }

    function frame(now) {
      if (skipped) now = Math.max(now, t0 + lastLand);
      items.forEach((it) => {
        const t = pose(it, now);
        if (t >= 1 && !it.landed) land(it, now);
        if (it.burst) it.burst.update(Math.min(1, (now - it.burstAt) / 900));
      });
      if (!settledAt && items.every((it) => it.landed)) {
        settledAt = now;
        caption.classList.add("on");
        resolveFn();
      }
      renderer.render(scene, camera);
      if (settledAt && now - settledAt > HOLD_MS) {
        if (!overlay.classList.contains("fade")) overlay.classList.add("fade");
        if (now - settledAt > HOLD_MS + 320) { finish(); return; }
      }
      raf = requestAnimationFrame(frame);
    }

    const handle = {
      skip() {
        if (!skipped) { skipped = true; return; }       // 第一次点：骰子直接落定
        if (settledAt) settledAt = -1e9;                   // 第二次点：立刻关掉
      },
      end() { resolveFn(); finish(); }
    };
    current = handle;
    App.dice3d._last = items;                         // 方便自动测试检查"朝上那面"对不对
    raf = requestAnimationFrame(frame);
    return done;
  }

  /* ---------- 开关 ---------- */
  function enabled() {
    if (App.settings.dice3d === false) return false;
    if (App.settings.dice3d == null && reducedMotion()) return false;
    return setup();
  }

  /* 测试用：这颗骰子现在朝向镜头的是哪个面（返回面上的点数） */
  function faceToward(mesh) {
    const toCam = camera.position.clone().sub(mesh.position).normalize();
    let best = null, bd = -2;
    shape(mesh.userData.sides).faces.forEach((f) => {
      const d = f.n.clone().applyQuaternion(mesh.quaternion).dot(toCam);
      if (d > bd) { bd = d; best = f.value; }
    });
    return best;
  }

  App.dice3d = {
    play, enabled, faceToward,
    supported: () => setup(),
    setEnabled(on) { App.settings.dice3d = !!on; App.saveSettings(); }
  };
})(window.App);
