import os, sqlite3, logging, html
from pathlib import Path
from telegram import Update, InlineKeyboardButton, InlineKeyboardMarkup
from telegram.ext import Application, CommandHandler, CallbackQueryHandler, ContextTypes

logging.basicConfig(level=logging.INFO, format='%(asctime)s %(levelname)s %(name)s: %(message)s')
log = logging.getLogger('asiq-shop')
DB_PATH = os.getenv('DB_PATH', 'data/shop.sqlite3')
TOKEN = os.getenv('BOT_TOKEN', '').strip()
ADMIN_IDS = {int(x.strip()) for x in os.getenv('ADMIN_IDS', '').split(',') if x.strip().isdigit()}
STORE_NAME = os.getenv('STORE_NAME', 'ASIQ GAMER SHOP')
BHARATPE_UPI_ID = os.getenv('BHARATPE_UPI_ID', '').strip()
SUPPORT_USERNAME = os.getenv('SUPPORT_USERNAME', '').strip().lstrip('@')

Path(DB_PATH).parent.mkdir(parents=True, exist_ok=True)
def db():
    c = sqlite3.connect(DB_PATH); c.row_factory = sqlite3.Row; return c

def init_db():
    with db() as c:
        c.executescript('''
        CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, username TEXT, first_name TEXT, joined_at TEXT DEFAULT CURRENT_TIMESTAMP);
        CREATE TABLE IF NOT EXISTS products(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, description TEXT DEFAULT '', price REAL NOT NULL, active INTEGER DEFAULT 1);
        CREATE TABLE IF NOT EXISTS orders(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, product_id INTEGER NOT NULL, amount REAL NOT NULL, status TEXT DEFAULT 'PENDING', created_at TEXT DEFAULT CURRENT_TIMESTAMP);
        ''')

def is_admin(uid): return uid in ADMIN_IDS
async def start(update: Update, context: ContextTypes.DEFAULT_TYPE):
    u = update.effective_user
    with db() as c: c.execute('INSERT OR IGNORE INTO users(id,username,first_name) VALUES(?,?,?)',(u.id,u.username or '',u.first_name or ''))
    kb = [[InlineKeyboardButton('🛍 Shop Now', callback_data='shop')], [InlineKeyboardButton('📦 My Orders', callback_data='orders')]]
    if SUPPORT_USERNAME: kb.append([InlineKeyboardButton('💬 Support', url='https://t.me/'+SUPPORT_USERNAME)])
    await update.message.reply_text(f'🛒 <b>{html.escape(STORE_NAME)}</b>\n\nWelcome! Browse products and place an order below.', parse_mode='HTML', reply_markup=InlineKeyboardMarkup(kb))

async def shop(update: Update, context: ContextTypes.DEFAULT_TYPE):
    q = update.callback_query
    if q: await q.answer(); target=q.message
    else: target=update.effective_message
    with db() as c: products=c.execute('SELECT * FROM products WHERE active=1 ORDER BY id DESC').fetchall()
    if not products:
        await target.reply_text('No products are listed yet. Please check back later.'); return
    rows=[[InlineKeyboardButton(f"{p['name']} — ₹{p['price']:.2f}", callback_data=f"product:{p['id']}")] for p in products]
    await target.reply_text('🛍 <b>Available products</b>', parse_mode='HTML', reply_markup=InlineKeyboardMarkup(rows))

async def callback(update: Update, context: ContextTypes.DEFAULT_TYPE):
    q=update.callback_query; await q.answer(); data=q.data
    if data=='shop': return await shop(update, context)
    if data=='orders':
        with db() as c: rows=c.execute('SELECT id,amount,status,created_at FROM orders WHERE user_id=? ORDER BY id DESC LIMIT 10',(q.from_user.id,)).fetchall()
        text='📦 <b>Your recent orders</b>\n\n'+'\n'.join(f"#{r['id']} — ₹{r['amount']:.2f} — {r['status']}" for r in rows) if rows else 'You have no orders yet.'
        return await q.message.reply_text(text,parse_mode='HTML')
    if data.startswith('product:'):
        pid=int(data.split(':',1)[1])
        with db() as c: p=c.execute('SELECT * FROM products WHERE id=? AND active=1',(pid,)).fetchone()
        if not p: return await q.message.reply_text('This product is no longer available.')
        text=f"<b>{html.escape(p['name'])}</b>\n{html.escape(p['description'])}\n\nPrice: <b>₹{p['price']:.2f}</b>"
        return await q.message.reply_text(text,parse_mode='HTML',reply_markup=InlineKeyboardMarkup([[InlineKeyboardButton('Place order',callback_data=f'order:{pid}')]]))
    if data.startswith('order:'):
        pid=int(data.split(':',1)[1])
        with db() as c:
            p=c.execute('SELECT * FROM products WHERE id=? AND active=1',(pid,)).fetchone()
            if not p: return await q.message.reply_text('Product unavailable.')
            cur=c.execute('INSERT INTO orders(user_id,product_id,amount) VALUES(?,?,?)',(q.from_user.id,pid,p['price'])); oid=cur.lastrowid
        if BHARATPE_UPI_ID:
            # This is a UPI intent/manual-payment flow, not a verified BharatPe API checkout.
            upi=f"upi://pay?pa={BHARATPE_UPI_ID}&pn={STORE_NAME.replace(' ','%20')}&am={p['price']:.2f}&cu=INR&tn=Order%20{oid}"
            kb=[[InlineKeyboardButton('Open UPI app',url=upi)]]
            paymsg=f"\n\nPayment UPI ID: <code>{html.escape(BHARATPE_UPI_ID)}</code>\nPay exact amount and contact admin with Order #{oid}."
        else: kb=[]; paymsg='\n\nPayment details are not configured yet. Contact the shop admin.'
        await q.message.reply_text(f"Order <b>#{oid}</b> created.\nAmount: <b>₹{p['price']:.2f}</b>\nStatus: PENDING"+paymsg,parse_mode='HTML',reply_markup=InlineKeyboardMarkup(kb) if kb else None)

async def admin_help(update, context):
    if not is_admin(update.effective_user.id): return await update.effective_message.reply_text('Admin only.')
    await update.effective_message.reply_text('Admin commands:\n/addproduct PRICE | NAME | DESCRIPTION\n/delproduct ID\n/products\n/orders\n/paid ORDER_ID\n\n/paid only marks an order after you independently verify payment in your BharatPe merchant account.')
async def addproduct(update, context):
    if not is_admin(update.effective_user.id): return await update.effective_message.reply_text('Admin only.')
    raw=' '.join(context.args); parts=[x.strip() for x in raw.split('|',2)]
    if len(parts)<2: return await update.effective_message.reply_text('Usage: /addproduct PRICE | NAME | DESCRIPTION')
    try: price=float(parts[0]); assert price>0
    except: return await update.effective_message.reply_text('Enter a valid positive price.')
    desc=parts[2] if len(parts)>2 else ''
    with db() as c: cur=c.execute('INSERT INTO products(name,description,price) VALUES(?,?,?)',(parts[1],desc,price)); pid=cur.lastrowid
    await update.effective_message.reply_text(f'Product added. ID: {pid}')
async def delproduct(update, context):
    if not is_admin(update.effective_user.id): return await update.effective_message.reply_text('Admin only.')
    if not context.args or not context.args[0].isdigit(): return await update.effective_message.reply_text('Usage: /delproduct ID')
    with db() as c: cur=c.execute('UPDATE products SET active=0 WHERE id=?',(int(context.args[0]),))
    await update.effective_message.reply_text('Product removed.' if cur.rowcount else 'Product not found.')
async def products_cmd(update, context):
    if not is_admin(update.effective_user.id): return await update.effective_message.reply_text('Admin only.')
    with db() as c: rows=c.execute('SELECT * FROM products ORDER BY id DESC').fetchall()
    await update.effective_message.reply_text('\n'.join(f"{p['id']}: {p['name']} — ₹{p['price']:.2f} ({'active' if p['active'] else 'hidden'})" for p in rows) or 'No products.')
async def orders_cmd(update, context):
    if not is_admin(update.effective_user.id): return await update.effective_message.reply_text('Admin only.')
    with db() as c: rows=c.execute('SELECT * FROM orders ORDER BY id DESC LIMIT 20').fetchall()
    await update.effective_message.reply_text('\n'.join(f"#{r['id']} user={r['user_id']} product={r['product_id']} ₹{r['amount']:.2f} {r['status']}" for r in rows) or 'No orders.')
async def paid(update, context):
    if not is_admin(update.effective_user.id): return await update.effective_message.reply_text('Admin only.')
    if not context.args or not context.args[0].isdigit(): return await update.effective_message.reply_text('Usage: /paid ORDER_ID')
    with db() as c:
        row=c.execute('SELECT user_id FROM orders WHERE id=?',(int(context.args[0]),)).fetchone()
        if row: c.execute("UPDATE orders SET status='PAID' WHERE id=? AND status='PENDING'",(int(context.args[0]),))
    if not row: return await update.effective_message.reply_text('Order not found.')
    await update.effective_message.reply_text('Order marked PAID. Ensure payment was verified in BharatPe first.')
    try: await context.bot.send_message(row['user_id'],f'Payment verified by admin for order #{context.args[0]}.')
    except Exception: pass

def main():
    if not TOKEN: raise SystemExit('Missing BOT_TOKEN environment variable.')
    init_db()
    app=Application.builder().token(TOKEN).build()
    app.add_handler(CommandHandler('start',start)); app.add_handler(CommandHandler('shop',shop))
    app.add_handler(CommandHandler('admin',admin_help)); app.add_handler(CommandHandler('addproduct',addproduct)); app.add_handler(CommandHandler('delproduct',delproduct)); app.add_handler(CommandHandler('products',products_cmd)); app.add_handler(CommandHandler('orders',orders_cmd)); app.add_handler(CommandHandler('paid',paid))
    app.add_handler(CallbackQueryHandler(callback))
    log.info('Starting %s',STORE_NAME)
    app.run_polling(drop_pending_updates=True)
if __name__=='__main__': main()
