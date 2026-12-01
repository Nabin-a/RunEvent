FROM node:24-bookworm-slim

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm install

COPY tsconfig.json vite.config.ts vite.admin.config.ts index.html ./
# static files Vite copies into dist as-is (event cover images under /event-covers/ …)
COPY public ./public
COPY src ./src
COPY admin ./admin
COPY server ./server

# public site -> dist/, Platform Owner console -> dist-admin/ (served on ADMIN_HOST only).
# PUBLIC_SITE_URL: where the console's "open the public page" links point (e.g. https://kratai.hybrid.run)
ARG PUBLIC_SITE_URL=
RUN npm run build && VITE_PUBLIC_SITE_URL="$PUBLIC_SITE_URL" npm run build:admin && mkdir -p /app/data

ENV NODE_ENV=production
ENV SERVE_STATIC=1
ENV API_HOST=0.0.0.0
ENV API_PORT=3001

EXPOSE 3001

CMD ["npx", "tsx", "server/index.ts"]
