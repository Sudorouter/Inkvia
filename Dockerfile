FROM node:22-bookworm-slim AS base

RUN sed -i 's/deb.debian.org/mirrors.huaweicloud.com/g' /etc/apt/sources.list.d/debian.sources \
    && sed -i "s@http://security.debian.org@https://mirrors.huaweicloud.com@g" /etc/apt/sources.list.d/debian.sources \
    && apt-get update

RUN apt-get install -y --no-install-recommends apt-transport-https ca-certificates ffmpeg tini
RUN npm config set registry https://registry.npmmirror.com \
    && npm install -g pnpm@12.26.0 \
    && pnpm config set registry https://registry.npmmirror.com


WORKDIR /app

ENV ELECTRON_SKIP_BINARY_DOWNLOAD=1 \
    NODE_ENV=production \
    INKVIA_LOCAL_PRODUCTION=1 \
    INKVIA_RUNTIME_PROFILE=production \
    NEXT_TELEMETRY_DISABLED=1 \
    TSX_DISABLE_CACHE=1 \
    APP_ROOT_DIR=/app \
    PASSWORD_CIPHER_ACTIVE_KEY_ID=web-v1 \
    APP_ORIGIN=http://127.0.0.1:3000

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=inkvia-pnpm-store,target=/pnpm-store \
    pnpm install --frozen-lockfile --store-dir=/pnpm-store

COPY . .
RUN pnpm run prebuild && pnpm run build

RUN install -d -m 0700 -o node -g node /var/lib/inkvia /var/lib/inkvia/uploads

USER node
EXPOSE 3000
CMD ["pnpm", "run", "start", "-H", "0.0.0.0"]
