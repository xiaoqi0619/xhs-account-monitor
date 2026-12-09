FROM node:24-bookworm-slim

ARG APT_MIRROR=""
ARG NPM_REGISTRY="https://registry.npmmirror.com"

ENV TZ=Asia/Shanghai \
    HOST=0.0.0.0 \
    PORT=3000 \
    XHS_CLOUD_MODE=1 \
    CHROME_EXECUTABLE_PATH=/usr/bin/chromium \
    NODE_ENV=production

WORKDIR /app

# 国内服务器构建时可通过 --build-arg APT_MIRROR=mirrors.aliyun.com 加速系统包下载
RUN if [ -n "$APT_MIRROR" ]; then \
      sed -i "s|deb.debian.org|${APT_MIRROR}|g; s|security.debian.org|${APT_MIRROR}|g" /etc/apt/sources.list.d/debian.sources; \
    fi && \
    apt-get update && \
    apt-get install -y --no-install-recommends \
      chromium \
      fonts-noto-cjk \
      fonts-noto-color-emoji \
      tzdata \
      ca-certificates \
      curl && \
    ln -snf /usr/share/zoneinfo/$TZ /etc/localtime && echo $TZ > /etc/timezone && \
    rm -rf /var/lib/apt/lists/*

COPY package.json ./
RUN npm install --omit=dev --registry="${NPM_REGISTRY}" && npm cache clean --force

COPY tsconfig.json ./
COPY config/config.example.json ./config/config.example.json
COPY src ./src
COPY scripts ./scripts

RUN mkdir -p storage/browser-profile storage/database storage/logs storage/photos storage/reports

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "src/main.ts", "--no-open"]
