# ASIQ GAMER SHOP — Render Python starter

This is a **new Python Telegram shop runtime** built from the supplied TeleBotHost export as a reference. The original JavaScript command files are preserved in `legacy_original/commands/` for reference; they are not executed by this Python app and have not been fully translated one-for-one.

## Render settings
- Service type: Background Worker
- Runtime: Python
- Build command: `pip install -r requirements.txt`
- Start command: `python main.py`

Set these environment variables in Render:
- `BOT_TOKEN`: Telegram bot token from BotFather (keep secret)
- `ADMIN_IDS`: your Telegram numeric user ID (comma-separated for multiple admins)
- `BHARATPE_UPI_ID`: merchant UPI ID, if you want to show a UPI intent
- `SUPPORT_USERNAME`: optional Telegram support username, without @
- `STORE_NAME`: optional; defaults to ASIQ GAMER SHOP
- `DB_PATH`: set to `/var/data/shop.sqlite3` when using a Render persistent disk mounted at `/var/data`

## Admin commands
- `/addproduct PRICE | NAME | DESCRIPTION`
- `/delproduct ID`
- `/products`
- `/orders`
- `/paid ORDER_ID`

Customers use `/start`, `/shop`, product buttons, and `/orders`.

## Important payment limitation
The current BharatPe part only creates a UPI payment intent using the merchant UPI ID. It **does not** verify payment automatically and is **not a BharatPe API integration**. Admin must independently verify payment in the BharatPe merchant app before using `/paid ORDER_ID`. Do not deliver digital goods based only on a screenshot or an unverified callback. For automatic verification, obtain official BharatPe merchant API/webhook documentation and credentials from BharatPe and implement signature verification before enabling auto-fulfilment.

## Data persistence
SQLite data is stored at `DB_PATH`. On Render, attach a persistent disk and use `/var/data/shop.sqlite3`; otherwise data may be lost when the instance is replaced.

## Compatibility note
The supplied TeleBotHost JavaScript uses platform-specific globals (`Bot`, `User`, `Api`, `request`, etc.). Those cannot run directly in Python or on Render. This ZIP includes a functional starter shop and retains the original JS files for reference, but it does **not** claim feature parity with every original command. Test in a private Telegram chat before production use.

Never commit `.env`, bot tokens, merchant secrets, or exported credentials to GitHub. Revoke any credential that was previously exposed in the uploaded archive.
