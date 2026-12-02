/* =========================================================
   pieces.js —— 「棋子管家」：谁站在场景地图的哪里。
   - 每一轮把所有棋子的实时位置写成一段文字，放进事实表给 DM 看。
   - DM 写标记时，这里负责找区域、找空格子、摆棋子：
       【登场：花火@舞台】          人物出现在「舞台」区域
       【登场：敌人·忆域迷因@观众席】 加一个敌人（也可以写 同伴· / 路人·）
       【移动：多莉@前台】          把棋子挪到某个区域
       【移动：多莉@你旁边】        挪到某个棋子旁边
       【退场：保安】               拿掉一个棋子（你自己的拿不掉）
   - 「@」后面的地方必须是这张图上的区域名，或「某人旁边」。写错了就不动，
     并告诉 DM 这里有哪些区域名。
   ========================================================= */
(function (App) {
  const norm = (s) => String(s || "").replace(/[\s「」『』《》()（）·•\-—_]+/g, "");
  const board = () => App.preset().board;
  const zones = () => (App.sceneZones ? App.sceneZones() : board().zones) || [];
  const tokens = () => App.state.tokens;
  const player = () => tokens().find((t) => t.kind === "player");
  const inside = (z, x, y) => x >= z.x && x < z.x + z.w && y >= z.y && y < z.y + z.h;
  const dist = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)); // 斜着走也算一格
  const taken = (skipId) => new Set(tokens().filter((t) => t.id !== skipId).map((t) => `${t.x},${t.y}`));
  const onBoard = (x, y) => x >= 0 && y >= 0 && x < board().cols && y < board().rows;

  /* 一格在哪个区域：有重叠时取小的那块（更具体） */
  function zoneAt(x, y) {
    return zones().filter((z) => inside(z, x, y)).sort((a, b) => a.w * a.h - b.w * b.h)[0] || null;
  }

  /* 按名字找区域：完全一样优先，其次互相包含（「舞台上」也能找到「舞台」） */
  function findZone(name) {
    const n = norm(name).replace(/(上|里|内|中|前|边|旁|那边|附近|门口)$/, "");
    if (!n) return null;
    const list = zones();
    return list.find((z) => norm(z.label) === n)
      || list.find((z) => norm(z.label).includes(n) || n.includes(norm(z.label)))
      || list.find((z) => norm(z.label).split(/[·•]/).some((part) => part && n.includes(part)))
      || null;
  }

  /* 区域里离中心最近的空格子；区域满了就找区域外最近的空格 */
  function freeIn(z, skipId) {
    const busy = taken(skipId), cx = z.x + (z.w - 1) / 2, cy = z.y + (z.h - 1) / 2;
    const cells = [];
    for (let y = z.y; y < z.y + z.h; y++) for (let x = z.x; x < z.x + z.w; x++) {
      if (onBoard(x, y) && !busy.has(`${x},${y}`)) cells.push({ x, y, d: Math.hypot(x - cx, y - cy) });
    }
    if (cells.length) return cells.sort((a, b) => a.d - b.d)[0];
    return freeNear({ x: Math.round(cx), y: Math.round(cy) }, skipId);
  }

  /* 某个点周围一圈一圈往外找空格子 */
  function freeNear(pt, skipId) {
    const busy = taken(skipId), b = board();
    for (let r = 1; r < Math.max(b.cols, b.rows); r++) {
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const x = pt.x + dx, y = pt.y + dy;
        if (onBoard(x, y) && !busy.has(`${x},${y}`)) return { x, y };
      }
    }
    return { x: pt.x, y: pt.y };
  }

  /* 按名字找棋子：「你」「我」= 玩家；剧本人物可以用简称 */
  function findToken(name) {
    const raw = String(name || "").trim();
    if (/^(你|我|玩家|主角)$/.test(raw)) return player();
    const n = norm(raw);
    if (!n) return null;
    const list = tokens();
    const npcs = App.preset().story?.npcs || [];
    const npc = npcs.find((x) => norm(x.name) === n) || npcs.find((x) => norm(x.name).includes(n) || n.includes(norm(x.name)));
    return list.find((t) => norm(t.name) === n)
      || (npc && list.find((t) => t.npcId === npc.id))
      || list.find((t) => norm(t.name).includes(n) || (norm(t.name).length >= 2 && n.includes(norm(t.name))))
      || null;
  }

  /* 「@」后面写的地方 → 一个格子。认不出返回 null */
  function resolveSpot(spot, skipId) {
    const s = String(spot || "").trim();
    if (!s) return null;
    const m = /^(.+?)(旁边|身边|附近|边上|面前|身旁|跟前|身后)$/.exec(s);
    if (m) {
      const t = findToken(m[1]);
      if (t) return freeNear(t, skipId);
    }
    const z = findZone(s);
    if (z) return freeIn(z, skipId);
    const t = findToken(s);           // 直接写人名，也当成「他旁边」
    if (t && t.id !== skipId) return freeNear(t, skipId);
    return null;
  }

  /* 「敌人·忆域迷因」→ { kind: "enemy", name: "忆域迷因" } */
  const KINDS = [["enemy", /^(敌人|敌|怪物|怪)[·•:：\s]*/], ["ally", /^(同伴|友方|伙伴|队友)[·•:：\s]*/], ["npc", /^(路人|NPC|npc|人物)[·•:：\s]*/]];
  function parseWho(raw) {
    let name = String(raw || "").trim(), kind = null;
    for (const [k, re] of KINDS) if (re.test(name)) { kind = k; name = name.replace(re, ""); break; }
    const hp = /[（(](敌|友|同伴|敌人)[)）]$/.exec(name);
    if (hp) { kind = kind || (hp[1].startsWith("敌") ? "enemy" : "ally"); name = name.replace(hp[0], ""); }
    return { kind, name: name.trim() };
  }
  /* 「花火@舞台」「多莉 → 前台」 */
  function split(value) {
    const i = String(value).search(/[@＠→]|->/);
    if (i < 0) return [String(value).trim(), ""];
    return [value.slice(0, i).trim(), value.slice(i).replace(/^([@＠→]|->)\s*/, "").trim()];
  }

  const zoneNames = () => zones().map((z) => z.label).join("、");

  /* ---------- 三个动作（ledger.js 调用，返回能撤销的记录） ---------- */
  function add(value) {
    const [who, spot] = split(value);
    const { kind, name } = parseWho(who);
    if (!name) return { ok: false, why: "没写名字" };
    const npcs = App.preset().story?.npcs || [];
    const npc = npcs.find((x) => norm(x.name) === norm(name)) || npcs.find((x) => norm(x.name).includes(norm(name)) || norm(name).includes(norm(x.name)));
    const short = npc && App.scene?.shortName ? App.scene.shortName(npc) : name.slice(0, 6);
    const old = findToken(npc ? npc.name : name);
    if (old && old.kind !== "player") {
      // 已经在场：有地方就当作「移动」，没地方就什么都不做
      if (!spot) return { ok: true, quiet: true, name: old.name, already: true };
      return move(`${old.name}@${spot}`);
    }
    let cell = spot ? resolveSpot(spot) : null;
    if (spot && !cell) return { ok: false, why: `这里没有「${spot}」。这张图的区域：${zoneNames()}` };
    if (!cell) cell = freeNear(player() || { x: 6, y: 4 });
    const k = kind || (npc ? "npc" : "npc");
    const hp = k === "enemy" ? 8 : 10;
    const t = { id: App.uid(), kind: k, npcId: npc ? npc.id : null, name: short, x: cell.x, y: cell.y, hp, maxHp: hp, initBonus: k === "enemy" ? 1 : 0 };
    tokens().push(t);
    const z = zoneAt(t.x, t.y);
    return { ok: true, name: t.name, tokenId: t.id, zone: z ? z.label : "", npcName: npc ? npc.name : t.name };
  }

  function move(value) {
    const [who, spot] = split(value);
    if (!spot) return { ok: false, why: "没写去哪儿，要写成「名字@区域」" };
    const t = findToken(who);
    if (!t) return { ok: false, why: `场上没有「${who}」` };
    const cell = resolveSpot(spot, t.id);
    if (!cell) return { ok: false, why: `这里没有「${spot}」。这张图的区域：${zoneNames()}` };
    const from = { x: t.x, y: t.y };
    t.x = cell.x; t.y = cell.y;
    const z = zoneAt(t.x, t.y);
    return { ok: true, name: t.name, tokenId: t.id, from, to: { x: t.x, y: t.y }, zone: z ? z.label : "", quiet: from.x === t.x && from.y === t.y };
  }

  function remove(value) {
    const [who] = split(value);
    const t = findToken(who);
    if (!t) return { ok: false, why: `场上没有「${who}」`, quiet: true };
    if (t.kind === "player") return { ok: false, why: "不能把玩家自己拿下场" };
    App.state.tokens = tokens().filter((k) => k.id !== t.id);
    App.state.combat.order = App.state.combat.order.filter((o) => o.tokenId !== t.id);
    if (App.state.selectedToken === t.id) App.state.selectedToken = null;
    return { ok: true, name: t.name, saved: JSON.parse(JSON.stringify(t)) };
  }

  function undo(rec) {
    if (rec.op === "add" && rec.tokenId) App.state.tokens = tokens().filter((t) => t.id !== rec.tokenId);
    if (rec.op === "move") { const t = tokens().find((k) => k.id === rec.tokenId); if (t) { t.x = rec.from.x; t.y = rec.from.y; } }
    if (rec.op === "remove" && rec.saved && !tokens().some((t) => t.id === rec.saved.id)) {
      const t = Object.assign({}, rec.saved), c = { x: t.x, y: t.y };
      if (taken().has(`${c.x},${c.y}`)) Object.assign(t, freeNear(c));
      tokens().push(t);
    }
  }

  /* ---------- 给 DM 看的实时位置 ---------- */
  const KIND_LABEL = { player: "玩家", ally: "同伴", enemy: "敌人", npc: "路人" };
  function text() {
    const list = tokens();
    if (!list.length) return "";
    const me = player(), zs = zones();
    const where = (t) => { const z = zoneAt(t.x, t.y); return z ? z.label + (z.exit ? "（出入口）" : "") : "空地"; };
    const lines = ["【场景地图上的实时位置（程序记录，以此为准；描写谁在哪、谁离谁多远时照这个来）】"];
    if (zs.length) lines.push("这张图的区域：" + zs.map((z) => z.label + (z.exit ? "（出入口）" : "")).join("、") + "。");
    list.forEach((t) => {
      const role = t.kind === "npc" ? (t.local ? "路人" : "人物") : KIND_LABEL[t.kind] || "人物";
      let line = `- ${t.kind === "player" ? "你（玩家）" : `${t.name}（${role}）`}：在「${where(t)}」`;
      if (me && t !== me) {
        const d = dist(t, me);
        line += d <= 1 ? "，紧挨着你" : d <= 3 ? `，离你 ${d} 格（很近）` : `，离你 ${d} 格`;
      }
      if (t.kind !== "player" && t.hp != null && t.hp <= 0) line += "，已经倒下";
      lines.push(line);
    });
    lines.push("要让人物出现、走动或离开时，写【登场：名字@区域】【移动：名字@区域】【退场：名字】；区域只能用上面列出的名字，也可以写「某人旁边」。");
    return lines.join("\n");
  }

  /* DM 只写了名字、没写标记时：看那句话里有没有区域名，有就放那里，没有就放玩家身边 */
  function guessSpot(text, alias) {
    const sentences = String(text).split(/[。！？!?\n]/).filter((s) => s.includes(alias));
    for (const s of sentences) {
      const z = zones().slice().sort((a, b) => b.label.length - a.label.length).find((k) => s.includes(k.label) || k.label.split(/[·•]/).some((p) => p.trim().length >= 2 && s.includes(p.trim())));
      if (z) return freeIn(z);
    }
    return freeNear(player() || { x: 6, y: 4 });
  }

  App.pieces = { text, add, move, remove, undo, findZone, findToken, zoneAt, freeIn, freeNear, resolveSpot, guessSpot, split };
})(window.App);
