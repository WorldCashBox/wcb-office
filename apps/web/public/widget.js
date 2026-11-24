(function () {
  var script = document.currentScript;
  if (!script) return;
  var publicKey = script.getAttribute("data-public-key");
  var api = script.getAttribute("data-api") || window.location.origin;
  if (!publicKey) return;

  var root = document.createElement("div");
  root.id = "wcb-agents-widget";
  root.style.cssText =
    "position:fixed;right:20px;bottom:20px;z-index:99999;font-family:Segoe UI,system-ui,sans-serif;";
  document.body.appendChild(root);

  var btn = document.createElement("button");
  btn.textContent = "Написать нам";
  btn.style.cssText =
    "background:#2563eb;color:#fff;border:0;border-radius:999px;padding:12px 18px;cursor:pointer;box-shadow:0 8px 24px rgba(0,0,0,.25);";
  root.appendChild(btn);

  var panel = document.createElement("div");
  panel.style.cssText =
    "display:none;width:320px;height:420px;background:#0f172a;color:#e2e8f0;border:1px solid #334155;border-radius:16px;margin-bottom:12px;overflow:hidden;flex-direction:column;";
  root.insertBefore(panel, btn);

  var header = document.createElement("div");
  header.textContent = "ИИ-сотрудник WorldCashbox";
  header.style.cssText = "padding:12px 14px;border-bottom:1px solid #334155;font-weight:600;";
  panel.appendChild(header);

  var msgs = document.createElement("div");
  msgs.style.cssText = "flex:1;overflow:auto;padding:12px;display:flex;flex-direction:column;gap:8px;";
  panel.appendChild(msgs);

  var form = document.createElement("form");
  form.style.cssText = "display:flex;gap:8px;padding:10px;border-top:1px solid #334155;";
  var input = document.createElement("input");
  input.placeholder = "Сообщение…";
  input.style.cssText =
    "flex:1;background:#020617;border:1px solid #334155;border-radius:10px;color:#fff;padding:8px 10px;";
  var send = document.createElement("button");
  send.textContent = "→";
  send.style.cssText =
    "background:#2563eb;color:#fff;border:0;border-radius:10px;padding:8px 12px;cursor:pointer;";
  form.appendChild(input);
  form.appendChild(send);
  panel.appendChild(form);

  var state = { conversationId: null, token: null, open: false };

  function bubble(role, text) {
    var el = document.createElement("div");
    el.textContent = text;
    el.style.cssText =
      "max-width:85%;padding:8px 10px;border-radius:12px;white-space:pre-wrap;line-height:1.35;font-size:14px;" +
      (role === "user"
        ? "align-self:flex-end;background:#1e293b;"
        : "align-self:flex-start;background:rgba(37,99,235,.2);");
    msgs.appendChild(el);
    msgs.scrollTop = msgs.scrollHeight;
  }

  async function ensureStarted() {
    if (state.conversationId) return;
    var res = await fetch(api + "/api/v1/desk/public/widget/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ public_key: publicKey, name: "Гость сайта" }),
    });
    if (!res.ok) throw new Error(await res.text());
    var data = await res.json();
    state.conversationId = data.conversation_id;
    state.token = data.widget_token;
  }

  btn.addEventListener("click", async function () {
    state.open = !state.open;
    panel.style.display = state.open ? "flex" : "none";
    if (state.open) {
      try {
        await ensureStarted();
      } catch (e) {
        bubble("assistant", "Не удалось подключить чат.");
      }
    }
  });

  form.addEventListener("submit", async function (e) {
    e.preventDefault();
    var text = input.value.trim();
    if (!text) return;
    input.value = "";
    bubble("user", text);
    try {
      await ensureStarted();
      var res = await fetch(api + "/api/v1/desk/public/widget/" + state.conversationId + "/messages", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Widget-Token": state.token,
        },
        body: JSON.stringify({ content: text }),
      });
      if (!res.ok) throw new Error(await res.text());
      var data = await res.json();
      data.forEach(function (m) {
        if (m.role !== "user") bubble(m.role, m.content);
      });
    } catch (err) {
      bubble("assistant", "Ошибка отправки. Попробуйте позже.");
    }
  });
})();