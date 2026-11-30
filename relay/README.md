# Sync service

A small mailbox between the laptops of one clinic, on your own Cloudflare account. It holds only encrypted messages that it
cannot read, and deletes each one when every laptop has received it.

You need it only if you use the app on several laptops. Do this once, on one PC with [Node.js](https://nodejs.org) 22 or newer.

## Install

1. Create a free account at https://dash.cloudflare.com (an email and a strong password; turn on two-step login).
2. Open a terminal in this folder (`relay`) and run:

   ```
   npm install
   npx wrangler login
   npx wrangler deploy
   ```

   `login` opens your browser: press Allow. `deploy` may ask you to choose a name for your address (`something.workers.dev`).
   At the end it prints the address of your service, for example `https://clinic-sync.something.workers.dev`.
3. Choose a setup key, so that only you can create a clinic on it (at least 20 random characters, and keep it somewhere safe):

   ```
   npx wrangler secret put SETUP_KEY
   ```

## Connect the laptops

1. First laptop (the one with the data): Settings › Laptops. Type the address, the setup key, a name for the laptop and your password. Turn on.
2. Every other laptop: install the app. On the first laptop press **Add laptop**. On the new one choose **Join my clinic** and type the address and the code.

## Good to know

- **Free plan:** Cloudflare's published free limits are far above what a clinic needs (100,000 requests and row writes a day). Check them
  from time to time, they can change. About 900 MB can wait in the service at once; Settings › Laptops shows how much does.
- **Your data is never only here.** Every laptop has all of it. If the service disappears, the laptops keep working, only not together.
- **Update the service** after an app update that says so: `npx wrangler deploy` in this folder.
- **Lost laptop:** block it in Settings › Laptops from another laptop. Then change the passwords of the people who used it.
