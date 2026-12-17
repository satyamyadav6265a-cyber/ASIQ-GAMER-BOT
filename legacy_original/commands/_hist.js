/**#command
name: /hist
answer:
keyboard:
parse_mode: markdown
aliases:
allow_only_group: false
need_reply: false
case_insensitive: false
is_web: 0
#command**/

// ================= SHARED HELPERS (auto-included in every command) =================
function CFG(k, d) { var v = Bot.getProperty(k); return (v === null || typeof v === "undefined" || v === "") ? d : v; }
function num(v, d) { var n = Number(v); return isFinite(n) ? n : d; }
function r2(n) { return Math.round(num(n, 0) * 100) / 100; }
function esc(s) { return String(s === null || typeof s === "undefined" ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
function money(n) { return "₹" + r2(n).toFixed(2); }
function fmtDate(t) { if (!t) return "-"; return new Date(Number(t) + 19800000).toISOString().slice(0, 16).replace("T", " "); }

var OWNER = String(CFG("owner_id", "7161592199"));
var UID = String(user.telegramid);
var CID = chat.chatid;
var IS_NEW = false;

function isAdmin(id) { id = String(typeof id === "undefined" ? UID : id); return id === OWNER || !!Bot.getProperty("co_admin_" + id); }
function displayName() { var n = String((user.first_name || "") + " " + (user.last_name || "")).trim(); return n || user.username || "User"; }

// ---------- users ----------
function newUser(id) {
  return { id: String(id), name: displayName(), username: user.username || "", joined: Date.now(), bal: 0, spent: 0,
    order_count: 0, orders: [], topups: [], ref_by: null, ref_paid: false, refs: 0, ref_earn: 0, last_daily: 0, daily_total: 0 };
}
function loadUser(id) { var u = Bot.getProperty("u_" + id); return (u && typeof u === "object") ? u : null; }
function saveUser(u) { Bot.setProperty("u_" + u.id, u, "json"); }
function ensureUser() {
  var u = loadUser(UID);
  if (!u) {
    u = newUser(UID); IS_NEW = true;
    var list = Bot.getProperty("users");
    if (!Array.isArray(list)) list = [];
    list.push(UID);
    Bot.setProperty("users", list, "json");
  } else {
    u.name = displayName(); u.username = user.username || "";
  }
  saveUser(u);
  return u;
}

// ---------- conversation state ----------
function getState() { var s = User.getProperty("st"); return (s && typeof s === "object") ? s : null; }
function setState(o) { User.setProperty("st", o, "json"); }
function clearState() { User.setProperty("st", "", "string"); }

// ---------- products ----------
function products() { var p = Bot.getProperty("products"); return Array.isArray(p) ? p : []; }
function saveProducts(p) { Bot.setProperty("products", p, "json"); }
function stockOf(prod) { var n = 0; if (prod && prod.plans) for (var i = 0; i < prod.plans.length; i++) n += (prod.plans[i].keys || []).length; return n; }
function discPct() { return 0; }
function finalPrice(price, u) { return r2(num(price, 0)); }
function inc(k, by) { Bot.setProperty(k, String(r2(num(Bot.getProperty(k), 0) + by)), "string"); }

function linkOf(v) {
  v = String(v || "").trim(); if (!v) return "";
  if (/^https?:\/\//i.test(v)) return v;
  if (/^t\.me\//i.test(v)) return "https://" + v;
  return "https://t.me/" + v.replace(/^@/, "");
}

// ---------- telegram helpers ----------
function B(text, data, style, icon) { var b = { text: text, callback_data: data }; if (style) b.style = style; if (icon) b.icon_custom_emoji_id = String(icon); return b; }
function Ub(text, url, style, icon) { var b = { text: text, url: url }; if (style) b.style = style; if (icon) b.icon_custom_emoji_id = String(icon); return b; }
function tgE(id, fb) { return "<tg-emoji emoji-id=\"" + id + "\">" + fb + "</tg-emoji>"; }
function fmtFull(t) { if (!t) return "-"; return new Date(Number(t) + 19800000).toISOString().slice(0, 19).replace("T", " "); }
function findProduct(name) { var ps = products(); for (var q = 0; q < ps.length; q++) if (ps[q].name === name) return ps[q]; return null; }
// group orders by product name, newest product first, newest key first
function groupOrders(list) {
  var g = [], idx = {};
  for (var q = list.length - 1; q >= 0; q--) {
    var n = String(list[q].p);
    if (idx[n] === undefined) { idx[n] = g.length; g.push({ name: n, items: [] }); }
    g[idx[n]].items.push(list[q]);
  }
  return g;
}
function qid() { if (!request) return null; return request.id || (request.callback_query && request.callback_query.id) || null; }
function isCb() { return !!(request && request.message && request.message.message_id && qid()); }
function ack(text, alert) {
  var q = qid(); if (!q) return;
  try { var o = { callback_query_id: String(q) }; if (text) { o.text = text; o.show_alert = !!alert; } Api.answerCallbackQuery(o); } catch (e) {}
}
function fail(text) { if (qid()) ack(text, true); else Api.sendMessage({ chat_id: CID, text: text }); }
function sendTo(id, text, rows) {
  var o = { chat_id: id, text: text, parse_mode: "HTML", disable_web_page_preview: true };
  if (rows) o.reply_markup = JSON.stringify({ inline_keyboard: rows });
  try { Api.sendMessage(o); } catch (e) {}
}
// Edit the tapped message (or send a new one when called from plain text / a photo message)
function show(text, rows) {
  var markup = JSON.stringify({ inline_keyboard: rows || [] });
  ack();
  if (isCb()) {
    var m = request.message;
    if (m.photo || m.video || m.document) {
      try { Api.deleteMessage({ chat_id: CID, message_id: m.message_id }); } catch (e) {}
      Api.sendMessage({ chat_id: CID, text: text, parse_mode: "HTML", disable_web_page_preview: true, reply_markup: markup });
    } else {
      Api.editMessageText({ chat_id: CID, message_id: m.message_id, text: text, parse_mode: "HTML", disable_web_page_preview: true, reply_markup: markup });
    }
  } else {
    Api.sendMessage({ chat_id: CID, text: text, parse_mode: "HTML", disable_web_page_preview: true, reply_markup: markup });
  }
}
var BACK = [B("Back", "/back", "primary", "5240177683886784793")];
// ---------- global Maintenance Mode (bot off for all users; admins bypass) ----------
if (CFG("maint_mode", "") === "1" && !isAdmin()) {
  try {
    var mmLink = linkOf(CFG("update_link", ""));
    show("🛠 <b>Bot Under Maintenance</b>\n\nThe bot is currently under maintenance. Please check back later — sorry for the inconvenience!",
      mmLink ? [[{ text: "Check Update", url: mmLink, style: "primary" }]] : []);
  } catch (e) {}
  return;
}


try {
  var u = ensureUser(); clearState();
  var kind = String(params || "").trim();
  var text = "", i;
  if (kind === "topups") {
    var t = u.topups.slice(-15).reverse();
    text = "💳 <b>Top-up History</b> (last " + t.length + ")\n\n";
    if (!t.length) text += "No top-ups yet.";
    for (i = 0; i < t.length; i++)
      text += "#" + t[i].id + " • " + money(t[i].amount) + " • " + (t[i].status === "approved" ? "✅" : t[i].status === "rejected" ? "❌" : "⏳") + " " + t[i].status + " • " + fmtDate(t[i].t) + "\n";
  } else if (kind.indexOf("prod ") === 0) {
    // one product: its keys, newest first, with the product's own channel button
    var groupsP = groupOrders(u.orders);
    var gi = parseInt(kind.slice(5), 10);
    var gp = groupsP[gi];
    if (!gp) { show("❌ Product not found.", [[B("Back", "/hist orders", "primary", "5240177683886784793")]]); return; }
    var prodP = findProduct(gp.name);
    var picP = prodP && prodP.icon ? String(prodP.icon) : "";
    text = (picP ? tgE(picP, "📦") : "📦") + " <b>" + esc(gp.name) + "</b>\n" +
      "You've bought " + gp.items.length + " key" + (gp.items.length > 1 ? "s" : "") + " from this product:\n" +
      "────────────────────\n";
    for (i = 0; i < gp.items.length; i++) {
      var it = gp.items[i];
      text += "🕐 " + fmtFull(it.t) + " — " + esc(it.l) + "\n" +
        tgE("5422779872038626214", "🔑") + " <code>" + esc(it.key) + "</code>\n\n";
    }
    var chLink = linkOf(prodP && prodP.upd_link ? prodP.upd_link : CFG("update_link", ""));
    var rowsP = [];
    if (chLink) rowsP.push([Ub("Product Channel", chLink, "primary", "4947513368182260483")]);
    rowsP.push([B("Back", "/hist orders", "primary", "5240177683886784793")]);
    show(text, rowsP);
  } else {
    // product list
    var groups = groupOrders(u.orders);
    text = tgE("5422779872038626214", "🔑") + " <b>My Key</b>\n\n";
    var rowsL = [];
    if (!groups.length) text += "No orders yet.";
    else text += "Select a product to view your keys:";
    for (i = 0; i < groups.length; i++) {
      var gpr = findProduct(groups[i].name);
      var gic = gpr && gpr.icon ? String(gpr.icon) : "";
      rowsL.push([B(groups[i].name + " (" + groups[i].items.length + ")", "/hist prod " + i, "success", gic || "5422779872038626214")]);
    }
    rowsL.push([B("Back", "/profile", "primary", "5240177683886784793")]);
    show(text, rowsL);
  }
} catch (err) {
  Bot.sendMessage("⚠️ Error: " + err.message);
}
