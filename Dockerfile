# The app image: builds the web app and the API, then runs the API, which also serves the built
# web app and the product images (one container, one port). `docker compose up` adds Postgres
# and the local LLM; see docker-compose.yml.
#
# Debian (glibc), not Alpine: onnxruntime-node, which computes the embeddings inside the API, needs glibc.
ARG NODE_IMAGE=docker.io/library/node:24-bookworm-slim

# ---- deps: all dependencies, dev included. Cached until a package.json or the lockfile changes.
FROM ${NODE_IMAGE} AS deps
WORKDIR /app
# onnxruntime-node's postinstall otherwise downloads its CUDA libraries on linux/x64; we run on the CPU.
ENV ONNXRUNTIME_NODE_INSTALL=skip
COPY package.json package-lock.json ./
COPY api/package.json api/
COPY web/package.json web/
RUN npm ci --no-audit --no-fund

# ---- build: web (tsc + vite -> web/dist), api (tsc -> api/dist), demo product images (-> api/public/images)
FROM deps AS build
COPY api api
COPY web web
RUN npm run build -w web \
 && npm run build -w api \
 && if [ -f api/scripts/generate-images.mjs ]; then node api/scripts/generate-images.mjs; fi \
 && mkdir -p api/public/images

# ---- runtime: the API's production dependencies, compiled code, migrations, images and the web build
FROM ${NODE_IMAGE} AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    ONNXRUNTIME_NODE_INSTALL=skip \
    PORT=4000 \
    MODELS_DIR=/app/models
COPY package.json package-lock.json ./
COPY api/package.json api/
COPY web/package.json web/
# Then drop onnxruntime-node's macOS/Windows binaries (~220 MB) that a Linux container never loads.
# Keep onnxruntime-web: the API serves its dist/ at /ort for on-device search in the browser.
RUN npm ci --omit=dev --workspace=api --no-audit --no-fund \
 && npm cache clean --force \
 && rm -rf node_modules/onnxruntime-node/bin/napi-v6/darwin \
           node_modules/onnxruntime-node/bin/napi-v6/win32
COPY api/migrations api/migrations
COPY --from=build /app/api/dist api/dist
COPY --from=build /app/api/public api/public
COPY --from=build /app/web/dist web/dist
# The embedding model is downloaded here on first use; compose mounts a named volume on it.
RUN mkdir -p /app/models && chown node:node /app/models
USER node
EXPOSE 4000
CMD ["node", "api/dist/index.js"]
