/* =========================================================
   claude-dm.js —— 备用 DM：网页放在 Claude 网页链接里打开时，
   可以借用你自己的 Claude 账号来当 DM。
   - 没填 DeepSeek 密钥，或者 DeepSeek 连不上（被网页链接挡住），就用它。
   - 在电脑上直接双击 index.html 打开时，这里什么都不做，和以前一样。
   ========================================================= */
window.App = window.App || {};

(function (App) {
  let ready = null;
  let sampleFn = null;

  function get() {
    if (!ready) {
      ready = (window.claude && typeof window.claude.use === "function")
        ? window.claude.use("sample").then((s) => (sampleFn = s || null)).catch(() => null)
        : Promise.resolve(null);
    }
    return ready;
  }

  /* 把 DeepSeek 格式的消息（system / user / assistant）换成 Claude 能收的对话 */
  function toTurns(messages) {
    const sys = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
    const rest = messages.filter((m) => m.role !== "system" && String(m.content || "").trim());
    const head = "【你是这场单人跑团的 DM。下面是你的设定和规则，请严格遵守，用中文回答，不要提到你是哪个 AI。】\n" + sys;
    const turns = [];
    const push = (role, content) => {
      const last = turns[turns.length - 1];
      if (last && last.role === role) last.content += "\n" + content;
      else turns.push({ role, content });
    };
    if (!rest.length || rest[0].role !== "user") push("user", head + "\n\n（游戏开始。）");
    rest.forEach((m, i) => push(m.role === "assistant" ? "assistant" : "user",
      i === 0 && m.role === "user" ? head + "\n\n" + m.content : m.content));
    if (turns[turns.length - 1].role !== "user") push("user", "（请继续。）");
    return turns;
  }

  /* 网络被挡住时 fetch 会抛 TypeError（Failed to fetch / Load failed） */
  const isBlocked = (err) => err instanceof TypeError;

  App.claudeDM = {
    get,
    isBlocked,
    get available() { return !!sampleFn; },
    deepseekBlocked: false,
    async ask(messages, onText) {
      const s = await get();
      if (!s) throw new Error("Claude 不可用");
      try {
        const r = await s(toTurns(messages), {
          cache: false,
          onText: onText ? ({ text }) => onText(text) : undefined
        });
        return r.text;
      } catch (e) {
        const why = {
          not_granted: "你没有允许这个网页使用 Claude",
          rate_limited: "用得太快了，等一会儿再试",
          quota_exceeded: "Claude 用量到上限了"
        }[e && e.code];
        throw new Error(why || (e && e.message) || "Claude 没有回应");
      }
    }
  };

  get().then(() => App.dm?.updateStatus());
})(window.App);
