# Docker image for service mode (FR-1003, decision D-17). Task T-33.
#
# Build context: do not build with the repository as the context. Make the context with
#   npm run build && node scripts/docker-context.ts --out <folder>
# It holds the tarballs of the packages, a package.json, a package-lock.json, this file and .dockerignore.
#
# Build (no default for the checksum, see scripts/gitleaks-checksums.json for the pinned values):
#   docker build \
#     --build-arg GITLEAKS_VERSION=8.28.0 \
#     --build-arg GITLEAKS_SHA256=<SHA-256 of the linux archive of your CPU> \
#     -t railhand:local <folder>
#
# The image has no secret, no agent CLI and no language toolchain. A team adds them with its own FROM image.

# ---- Stage 1: gitleaks, from the release page, with a SHA-256 check -------------------------------
FROM node:26-bookworm-slim AS gitleaks
ARG GITLEAKS_VERSION=8.28.0
ARG GITLEAKS_SHA256=
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl \
    && rm -rf /var/lib/apt/lists/*
RUN set -eu; \
    if [ -z "${GITLEAKS_SHA256}" ]; then \
        echo "ERROR: build argument GITLEAKS_SHA256 is empty. Pin the SHA-256 of the gitleaks ${GITLEAKS_VERSION} archive for this CPU in scripts/gitleaks-checksums.json and pass it with --build-arg GITLEAKS_SHA256=<value>." >&2; \
        exit 1; \
    fi; \
    case "$(dpkg --print-architecture)" in \
        amd64) arch=x64 ;; \
        arm64) arch=arm64 ;; \
        *) echo "ERROR: CPU $(dpkg --print-architecture) is not supported." >&2; exit 1 ;; \
    esac; \
    file="gitleaks_${GITLEAKS_VERSION}_linux_${arch}.tar.gz"; \
    curl -fsSL -o "/tmp/${file}" "https://github.com/gitleaks/gitleaks/releases/download/v${GITLEAKS_VERSION}/${file}"; \
    echo "${GITLEAKS_SHA256}  /tmp/${file}" | sha256sum -c - \
        || { echo "ERROR: the SHA-256 of ${file} does not match GITLEAKS_SHA256." >&2; exit 1; }; \
    tar -xzf "/tmp/${file}" -C /usr/local/bin gitleaks; \
    chmod 0755 /usr/local/bin/gitleaks; \
    rm -f "/tmp/${file}"

# ---- Stage 2: the packages, without dev dependencies and without install scripts ------------------
FROM node:26-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY tarballs ./tarballs
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund

# ---- Stage 3: the image ---------------------------------------------------------------------------
FROM node:26-bookworm-slim
LABEL org.opencontainers.image.title="railhand" \
      org.opencontainers.image.description="Railhand in service mode" \
      org.opencontainers.image.licenses="Apache-2.0"

RUN apt-get update \
    && apt-get install -y --no-install-recommends git ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --gid 10001 orch \
    && useradd --uid 10001 --gid 10001 --no-create-home --home-dir /data/home --shell /usr/sbin/nologin orch \
    && mkdir -p /app/plugins /data/work /data/home /data/cache \
    && chown -R 10001:10001 /app/plugins /data

COPY --from=gitleaks /usr/local/bin/gitleaks /usr/local/bin/gitleaks
# The code is owned by root, so the process cannot change it. Only /app/plugins and /data are writable.
COPY --from=deps /app/node_modules /app/node_modules
COPY --from=deps /app/package.json /app/package-lock.json /app/

ENV PATH=/app/node_modules/.bin:${PATH} \
    HOME=/data/home \
    RAILHAND__MODE=service \
    RAILHAND__WORK_DIR=/data/work \
    RAILHAND__PLUGINS__DIR=/app/plugins \
    NPM_CONFIG_CACHE=/data/cache/npm \
    NPM_CONFIG_UPDATE_NOTIFIER=false \
    GRADLE_USER_HOME=/data/cache/gradle

WORKDIR /app
USER 10001:10001
VOLUME ["/data"]

# `railhand health` reads the heartbeat file of `serve`. The start period gives the first tick time.
HEALTHCHECK --interval=60s --timeout=15s --start-period=120s --retries=3 CMD ["railhand", "health"]

ENTRYPOINT ["railhand"]
CMD ["serve"]
