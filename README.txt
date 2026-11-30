APP STORE BOT + ADMIN PANEL
===========================
1) index.js me CONFIG badlo: BOT_TOKEN, ADMIN_IDS, ADMIN_PASSWORD
   (UPI ID, store name, support, button text/color baad me panel se badal sakte ho)
2) Ye poora folder GitHub repo me daalo.
3) Render -> New -> Web Service -> repo select
   Build: npm install     Start: npm start
4) Deploy ke baad:
   https://<tera-app>.onrender.com/admin  -> password dalo -> panel khul jayega
5) Admin account se bot ko ek baar /start karo (file upload ke liye zaroori).
6) Free plan sota hai: UptimeRobot se https://<tera-app>.onrender.com/ ko har 5 min ping karo.
7) Data (data.json) Render free par redeploy me mit sakta hai -> paid plan + Disk
   lagao aur DB_FILE=/data/data.json env var set karo.
