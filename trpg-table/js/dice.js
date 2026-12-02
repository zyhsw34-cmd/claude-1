/* =========================================================
   dice.js —— 骰子区。
   App.dice.roll("2d6+3")   普通掷骰
   App.dice.check("agi", 13) 属性检定（d20 + 属性 ≥ 难度）
   ========================================================= */
(function (App) {
  const rand = (n) => 1 + Math.floor(Math.random() * n);

  /* 解析 "2d6+3"、"d20"、"1d8-1+d4" 这种式子 */
  function parse(expr) {
    const s = String(expr).replace(/\s+/g, "").toLowerCase();
    if (!s || !/^([+-]?(\d*d\d+|\d+))+$/.test(s)) return null;
    const parts = s.match(/[+-]?(\d*d\d+|\d+)/g);
    return parts.map((p) => {
      const sign = p[0] === "-" ? -1 : 1;
      const body = p.replace(/^[+-]/, "");
      if (body.includes("d")) {
        const [n, m] = body.split("d");
        return { sign, count: Math.min(parseInt(n || "1", 10), 50), sides: parseInt(m, 10) };
      }
      return { sign, flat: parseInt(body, 10) };
    });
  }

  function roll(expr) {
    const terms = parse(expr);
    if (!terms) return null;
    let total = 0;
    const pieces = [];
    const dice = [];   // 每一颗骰子的面数和点数，给 3D 动画用
    terms.forEach((t) => {
      if (t.flat != null) { total += t.sign * t.flat; pieces.push(`${t.sign < 0 ? "-" : "+"}${t.flat}`); return; }
      const rolls = Array.from({ length: t.count }, () => rand(t.sides));
      rolls.forEach((value) => dice.push({ sides: t.sides, value }));
      total += t.sign * rolls.reduce((a, b) => a + b, 0);
      pieces.push(`${t.sign < 0 ? "-" : "+"}${t.count}d${t.sides}[${rolls.join(",")}]`);
    });
    return { expr, total, dice, text: pieces.join(" ").replace(/^\+/, "") };
  }

  /* 属性检定 */
  function check(attrKey, dc, mode) {
    const r = App.preset().rules;
    const bonus = App.state.character.attrs[attrKey] || 0;
    const a = rand(r.die), b = rand(r.die);
    const nat = mode === "adv" ? Math.max(a, b) : mode === "dis" ? Math.min(a, b) : a;
    const total = nat + bonus;
    const crit = nat >= r.critOn, fumble = nat <= r.fumbleOn;
    // 档位由代码算：差值 = 合计 − 难度；骰出最大升一档，骰出最小降一档
    const margin = total - dc;
    let tier = App.tierOf ? App.tierOf(margin) : (margin >= 0 ? 2 : 3);
    const tiers = App.tiers ? App.tiers() : [];
    if (crit) tier = Math.max(0, tier - 1);
    if (fumble) tier = Math.min(tiers.length - 1, tier + 1);
    const tierLabel = tiers[tier]?.label || "";
    const success = tiers.length ? tier <= tiers.findIndex((t) => t.min === 0) : (crit || (!fumble && total >= dc));
    return {
      attrKey, dc, mode, die: r.die, nat, bonus, total, crit, fumble, success, margin, tier, tierLabel,
      rolls: mode === "normal" ? [a] : [a, b]
    };
  }

  /* ---------- 显示 ---------- */
  function show(face, html, cls) {
    const el = App.$("#die-face");
    el.textContent = face;
    el.className = "die-face";
    void el.offsetWidth; // 让动画每次都重新播放
    el.classList.add("rolling");
    if (cls) el.classList.add(cls);
    App.$("#dice-detail").innerHTML = html;
  }

  /* 先让 3D 骰子演完，再显示结果、写日志、告诉 DM。
     点数早就算好了，动画只是把它"演"出来；关掉动画或设备不支持时直接显示。 */
  function present(dice, anim, then) {
    const d3 = App.dice3d;
    if (d3 && dice && dice.length && d3.enabled()) {
      App.$("#die-face").textContent = "…";
      d3.play(dice, anim).then(then);
    } else {
      then();
    }
  }

  function tellDM(text, autoReply) {
    if (!App.$("#dice-to-dm").checked && !autoReply) return;
    App.dm.addRoll(text, autoReply);
  }

  App.dice = {
    roll, check, parse,

    doRoll(expr) {
      const res = roll(expr);
      if (!res) { show("?", "看不懂这个式子，试试 2d6+3"); return null; }
      const html = `<b>${res.total}</b>　${App.esc(res.text)}`;
      present(res.dice, { caption: `<b>${res.total}</b><small>${App.esc(res.text)}</small>` }, () => {
        show(res.total, html);
        App.log(`掷 <b>${App.esc(expr)}</b> = <b>${res.total}</b>　<small>${App.esc(res.text)}</small>`);
        tellDM(`掷骰 ${expr} = ${res.total}（${res.text}）`);
      });
      return res;
    },

    doCheck(attrKey, dc, mode, fromDM) {
      const c = check(attrKey, dc, mode || "normal");
      const label = App.attrLabel(attrKey);
      const modeText = { normal: "", adv: "（优势）", dis: "（劣势）" }[c.mode];
      const verdict = (c.tierLabel || (c.success ? "成功" : "失败")) + (c.crit ? "（骰出最大，升一档）" : c.fumble ? "（骰出最小，降一档）" : "");
      const sign = c.bonus >= 0 ? "+" : "";
      const tone = c.crit ? "crit" : c.fumble ? "fumble" : "";
      // 优势/劣势掷两颗：没被采用的那颗落地后变暗
      const keep = c.rolls.length > 1 ? c.rolls.indexOf(c.nat) : 0;
      const dice = c.rolls.map((value, i) => ({ sides: c.die, value, dim: i !== keep }));
      const caption = `<b>${c.total}</b><small>${App.esc(label)}检定${modeText}　${c.nat} ${sign}${c.bonus}　vs ${dc}</small><em>${App.esc(verdict)}</em>`;
      present(dice, { caption, tone }, () => {
        show(c.nat, `${label}检定${modeText}<br><b>${c.total}</b> = ${c.rolls.join("/")} ${sign}${c.bonus}　vs ${dc}　<b>${verdict}</b>`, tone);
        App.log(`${label}判定${modeText} <b>${c.total}</b> vs ${dc} → <b>${App.esc(verdict)}</b>`, c.success ? "good" : "bad");
        const ms = c.margin >= 0 ? "+" + c.margin : c.margin;
        tellDM(`【判定结果·程序计算】${label}${modeText}：骰出 ${c.rolls.join("/")}，${sign}${c.bonus}，合计 ${c.total}，难度 ${dc}，差值 ${ms} → ${verdict}。` +
          (c.tierLabel ? `请严格按「${c.tierLabel}」描写结果，不要改档。` : ""), fromDM);
      });
      return c;
    },

    init() {
      // 「3D 动画」开关：设备不支持 3D 时藏起来
      const t3 = App.$("#dice-3d");
      if (t3) {
        if (!App.dice3d || !App.dice3d.supported()) t3.closest("label").hidden = true;
        else {
          t3.checked = App.dice3d.enabled();
          t3.addEventListener("change", () => App.dice3d.setEnabled(t3.checked));
        }
      }

      const sides = [4, 6, 8, 10, 12, 20, 100];
      const wrap = App.$("#dice-buttons");
      wrap.innerHTML = sides.map((s) => `<button class="btn" data-d="${s}">d${s}</button>`).join("") +
        `<button class="btn" data-d="2d6">2d6</button>`;
      wrap.addEventListener("click", (e) => {
        const d = e.target.closest("button")?.dataset.d;
        if (d) this.doRoll(d.includes("d") ? d : `1d${d}`);
      });

      App.$("#dice-expr-form").addEventListener("submit", (e) => {
        e.preventDefault();
        const v = App.$("#dice-expr").value.trim();
        if (v) this.doRoll(v);
      });

      const sel = App.$("#check-attr");
      sel.innerHTML = App.preset().attributes.map((a) => `<option value="${a.key}">${a.label}</option>`).join("");
      App.$("#check-form").addEventListener("submit", (e) => {
        e.preventDefault();
        this.doCheck(sel.value, parseInt(App.$("#check-dc").value, 10) || 13, App.$("#check-mode").value);
      });
    }
  };
})(window.App);
