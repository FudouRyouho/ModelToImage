FROM node:22-alpine AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# Optional: unlocks outputs above 1024 px (see README).
ARG MTI_MAX_OUTPUT_SIZE
ENV MTI_MAX_OUTPUT_SIZE=$MTI_MAX_OUTPUT_SIZE
RUN npm run test && npm run test:spa

FROM nginx:stable-alpine AS runtime
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/build/client/ /usr/share/nginx/html/

EXPOSE 80
HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1/healthz || exit 1
