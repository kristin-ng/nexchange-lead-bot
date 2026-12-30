# nexchange lead bot

Telegram bot: Add Lead, My Leads, Event (targets, report, Kommo CSV export).

    cp .env.example .env   # fill in BOT_TOKEN, RESPONSIBLE_USER
    npm install && npm start

## Funnel and daily report
The new-lead form has optional deal fields (volume or users, share, margin, stage, go-live). Blank fields never overwrite saved values; the first start keeps a copy of your data as store.pre-deals.json.
Margin is in bps, filled in as 35; type over it for a different rate (for mixed pairs, the blended rate across all volume).
On a lead tap 💰 Deal (`500k` alone, or `500k 25 30 60` = monthly volume, margin bps, close probability %, days), then 🏆 Won / ❌ Lost when it closes.
📈 Funnel shows worth × probability = new revenue after weighted time to close. Missing probability/days default to 20% / 90 days until your own history replaces them.
📄 Daily report (or `/daily your notes`) sends you the daily report as a PDF to forward; tap Mark sent. On event days it arrives by itself from 21:00 UTC if not marked.

## One-page forms
Set WEBAPP_URL to the public https URL of the service. Then send /start to get the new menu: Add Lead and Add event open as Telegram Mini App forms.
