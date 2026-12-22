# nexchange lead bot

Telegram bot: Add Lead, My Leads, Event (targets, report, Kommo CSV export).

    cp .env.example .env   # fill in BOT_TOKEN, RESPONSIBLE_USER
    npm install && npm start

## One-page forms
Set WEBAPP_URL to the public https URL of the service. Then send /start to get the new menu: Add Lead and Add event open as Telegram Mini App forms.

## Daily messages
Every day at 22:00 the bot reminds you to finish logging leads; at midnight it sends a report of that day's leads. Times follow TZ (default Asia/Shanghai).
