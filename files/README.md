# 〇〇カフェ - Mobile Order (Server + Kitchen)

What’s included:
- index.html, menu.json: frontend for customers
- kitchen.html: kitchen UI using authenticated WebSocket (token passed as subprotocol)
- server.js: Express + WebSocket server with SQLite persistence
- Dockerfile / docker-compose.yml
- node-app.service: example systemd unit (if you prefer running Node directly)

Quick local run (without Docker):
1. npm ci
2. mkdir -p data
3. ADMIN_TOKEN=yourtoken node server.js
4. Open http://localhost:3000/index.html and http://localhost:3000/kitchen.html

Run with Docker Compose:
1. ADMIN_TOKEN=yourtoken docker-compose up --build

Security notes:
- Keep ADMIN_TOKEN secret. In production use a long random token or proper auth.
- Use HTTPS (reverse proxy like nginx) and restrict origins.
- Replace in-memory configs with secrets manager for keys.

If you want Stripe integration, provide your Stripe secret key or confirm you want me to add placeholders and code for Checkout Session creation.