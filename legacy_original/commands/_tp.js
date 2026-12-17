/**#command
name: /tp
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
function Ub(text, url, style) { var b = { text: text, url: url }; if (style) b.style = style; return b; }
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


// Top-up approve / reject (admins only). Usage from buttons: /tp ok <id>  |  /tp no <id>
// ---------- Proofs channel (purchase feedback post) ----------
// Posts "User Buy Feedback" to the admin-set proof channel. Returns "" on success, else the error text.
function proofSend(name, uid, pname, plabel, key) {
  try {
    var ch = String(CFG("proof_chat", "")).trim();
    if (!ch) return "Proof channel is not set.";
    var pbu = String(CFG("proof_bot", "asiq_gamer_bot")).replace(/^https?:\/\/t\.me\//i, "").replace(/^@/, "").trim();
    var pid0 = String(uid), pmid = pid0.length > 6 ? pid0.slice(0, 3) + "***" + pid0.slice(-3) : pid0.slice(0, 1) + "***";
    var pk = String(key || "").split("\n")[0], pmk = "Key:********" + pk.slice(-3);
    var ptm = new Date(Date.now() + 19800000).toISOString().slice(0, 19).replace("T", " ");
    var ptext = "┌ 🔔 <b>User Buy Feedback</b>\n│\n" +
      "├ 👤 <b>Name:</b> " + esc(name || "User") + "\n" +
      "├ 🆔 <b>User ID:</b> " + pmid + "\n" +
      "├ ⚙️ <b>Action:</b> Purchased: " + esc(pname) + " (" + esc(plabel) + ")\n" +
      "├ 🔑 <b>Key Delivered:</b> " + esc(pmk) + "\n" +
      "└ 📅 <b>Time:</b> " + ptm;
    var po = { chat_id: ch, text: ptext, parse_mode: "HTML", disable_web_page_preview: true };
    if (pbu) po.reply_markup = JSON.stringify({ inline_keyboard: [[{ text: "Start Bot & Buy Now", url: "https://t.me/" + pbu, style: "success" }]] });
    var pr = Api.sendMessage(po);
    if (pr && pr.ok === false) { var pw = String(pr.description || pr.error || "send failed"); Bot.setProperty("proof_last_error", pw, "string"); return pw; }
    Bot.setProperty("proof_last_error", "", "string");
    return "";
  } catch (e) { Bot.setProperty("proof_last_error", String(e.message), "string"); return String(e.message); }
}

try {
  if (!isAdmin()) { fail("❌ Admin only!"); return; }
  var a = String(params || "").trim().split(/\s+/);
  var act = a[0], id = parseInt(a[1], 10);
  var tp = Bot.getProperty("tp_" + id);
  if (!tp || typeof tp !== "object") { fail("❌ Request not found!"); return; }
  if (tp.status !== "pending") { fail("ℹ️ Already " + tp.status + "."); return; }

  var ok = (act === "ok");

  // ---- UPI product order: approve = deliver the key ----
  if (tp.kind === "buy") {
    tp.status = ok ? "approved" : "rejected";
    Bot.setProperty("tp_" + id, tp, "json");
    var bu = loadUser(tp.uid), note = "";
    if (ok && bu) {
      var bps = products(), bpi = -1, bpl = null, q, w;
      if (bps[tp.i] && bps[tp.i].name === tp.pname) bpi = tp.i;
      else for (q = 0; q < bps.length; q++) if (bps[q].name === tp.pname) { bpi = q; break; }
      if (bpi >= 0) {
        var bpp = bps[bpi].plans;
        if (bpp[tp.j] && bpp[tp.j].label === tp.plabel) bpl = bpp[tp.j];
        else for (w = 0; w < bpp.length; w++) if (bpp[w].label === tp.plabel) { bpl = bpp[w]; break; }
      }
      if (bpl && bpl.keys && bpl.keys.length) {
        var bkey = bpl.keys.shift(); saveProducts(bps);
        bu.spent = r2(num(bu.spent, 0) + tp.amount);
        bu.order_count = (bu.order_count || 0) + 1;
        bu.orders.push({ t: Date.now(), p: tp.pname, l: tp.plabel, price: tp.amount, key: bkey });
        if (bu.orders.length > 100) bu.orders = bu.orders.slice(-100);
        if (bu.ref_by && !bu.ref_paid) {
          var bref = loadUser(bu.ref_by);
          if (bref) {
            var bbonus = num(CFG("ref_bonus", 2), 2);
            bref.bal = r2(num(bref.bal, 0) + bbonus); bref.refs = (bref.refs || 0) + 1; bref.ref_earn = r2(num(bref.ref_earn, 0) + bbonus);
            saveUser(bref);
            if (bbonus > 0) sendTo(bref.id, "🎉 <b>Referral reward!</b>\nYour friend made their first purchase.\n💰 You earned <b>" + money(bbonus) + "</b>");
          }
          bu.ref_paid = true;
        }
        saveUser(bu);
        inc("st_orders", 1); inc("st_revenue", tp.amount);
        note = "🔑 Key delivered";
        sendTo(tp.uid, "✅ <b>Payment Approved!</b>\n\n📦 " + esc(tp.pname) + " — " + esc(tp.plabel) + "\n💵 Paid: <b>" + money(tp.amount) + "</b>\n\n🔑 <b>Your Key:</b>\n<code>" + esc(bkey) + "</code>\n\n<i>Saved in My Profile → Orders anytime.</i>",
          [[B("🛒 Buy More", "/buy", "danger"), B("Menu", "/back", "primary", "5240177683886784793")]]);
        proofSend(bu.name, bu.id, tp.pname, tp.plabel, bkey);
      } else {
        bu.bal = r2(num(bu.bal, 0) + tp.amount); saveUser(bu);
        note = "⚠️ Out of stock — " + money(tp.amount) + " credited to user wallet";
        sendTo(tp.uid, "✅ <b>Payment Approved</b>, but this plan just went out of stock.\n💰 " + money(tp.amount) + " added to your wallet instead.\n🌑 Balance: <b>" + money(bu.bal) + "</b>", [[B("🛒 Shop", "/buy", "danger")]]);
      }
    } else if (!ok) {
      sendTo(tp.uid, "❌ <b>Payment Rejected</b>\n\nOrder #" + id + " (" + money(tp.amount) + ") could not be verified.\nContact support if you already paid.", [[B("Menu", "/back", "primary", "5240177683886784793")]]);
    }
    var bcap = "🛒 <b>UPI Order #" + id + "</b>\n👤 " + esc(tp.name) + " (<code>" + tp.uid + "</code>)\n📦 " + esc(tp.pname) + " — " + esc(tp.plabel) + "\n💰 " + money(tp.amount) + "\n\n" +
      (ok ? "✅ <b>APPROVED</b>" : "❌ <b>REJECTED</b>") + " by <code>" + UID + "</code>" + (note ? "\n" + note : "");
    ack(ok ? "Approved ✅" : "Rejected ❌");
    if (isCb()) {
      var bm = request.message;
      try {
        if (bm.photo) Api.editMessageCaption({ chat_id: CID, message_id: bm.message_id, caption: bcap, parse_mode: "HTML", reply_markup: JSON.stringify({ inline_keyboard: [] }) });
        else Api.editMessageText({ chat_id: CID, message_id: bm.message_id, text: bcap, parse_mode: "HTML", reply_markup: JSON.stringify({ inline_keyboard: [] }) });
      } catch (e) {}
    }
    return;
  }

  tp.status = ok ? "approved" : "rejected";
  Bot.setProperty("tp_" + id, tp, "json");

  var tu = loadUser(tp.uid);
  if (tu) {
    for (var i = 0; i < tu.topups.length; i++) if (tu.topups[i].id === id) tu.topups[i].status = tp.status;
    if (ok) { tu.bal = r2(tu.bal + tp.amount); inc("st_topup", tp.amount); }
    saveUser(tu);
    sendTo(tp.uid, ok
      ? "✅ <b>Top-up Approved!</b>\n\n💰 " + money(tp.amount) + " added to your wallet.\n🌑 Balance: <b>" + money(tu.bal) + "</b>"
      : "❌ <b>Top-up Rejected</b>\n\nRequest #" + id + " (" + money(tp.amount) + ") could not be verified.\nContact support if you already paid.",
      [[B("Menu", "/back", "primary", "5240177683886784793")]]);
  }

  var cap = "💳 <b>Top-up #" + id + "</b>\n👤 " + esc(tp.name) + " (<code>" + tp.uid + "</code>)\n💰 " + money(tp.amount) + "\n\n" +
    (ok ? "✅ <b>APPROVED</b>" : "❌ <b>REJECTED</b>") + " by <code>" + UID + "</code>";
  ack(ok ? "Approved ✅" : "Rejected ❌");
  if (isCb()) {
    var m = request.message;
    try {
      if (m.photo) Api.editMessageCaption({ chat_id: CID, message_id: m.message_id, caption: cap, parse_mode: "HTML", reply_markup: JSON.stringify({ inline_keyboard: [] }) });
      else Api.editMessageText({ chat_id: CID, message_id: m.message_id, text: cap, parse_mode: "HTML", reply_markup: JSON.stringify({ inline_keyboard: [] }) });
    } catch (e) {}
  }
} catch (err) {
  Bot.sendMessage("⚠️ Error: " + err.message);
}
