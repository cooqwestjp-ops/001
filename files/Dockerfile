FROM node:18-alpine

WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci --production || npm install --production

COPY . .

# Ensure data dir for SQLite exists and is writable
RUN mkdir -p /app/data && chown -R node:node /app/data
USER node
EXPOSE 3000
ENV PORT=3000
ENV ADMIN_TOKEN=changeme
CMD ["node", "server.js"]