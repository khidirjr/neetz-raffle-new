# Neetz Raffle (Render Edition)

Ready-to-deploy Node.js Web Service for **Render** with simple Host PIN protection and auto-initializing Neon PostgreSQL tables.

## Deploy on Render (3 Minutes)

1. **Upload to GitHub:**
   Create a new GitHub repository and upload all files inside this folder (do **not** upload `.env` or `node_modules`).

2. **Create a Web Service on Render:**
   - Go to **dashboard.render.com** → **New +** → **Web Service** → select your GitHub repo.
   - **Runtime:** `Node`
   - **Build Command:** `npm install && npm run build`
   - **Start Command:** `npm start`
   - **Instance Type:** `Free`

3. **Add Environment Variables (before clicking Deploy):**
   - `DATABASE_URL` = your Neon PostgreSQL connection string
   - `HOST_PIN` = `neetz2026` (or any PIN you choose)

4. **Test & Pause Until Launch Day:**
   - Open `https://your-service.onrender.com` with your friend to test reserving and confirming a spot.
   - Open `https://your-service.onrender.com/?host=neetz2026` to unlock Host Controls and click **Reset raffle** when finished testing.
   - To deactivate the site until launch day: in Render, go to **Settings** → **Suspend Web Service**. When you're ready to go live, click **Resume**.
