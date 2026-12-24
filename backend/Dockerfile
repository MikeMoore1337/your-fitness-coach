# syntax=docker/dockerfile:1

FROM node:24-alpine@sha256:8a32c8cf649a49915a66e81e7a609223c708d0adabf288ee3f4077d765542f85 AS frontend-build
WORKDIR /frontend
ARG VITE_PWA_ENABLED=true
ENV VITE_PWA_ENABLED=$VITE_PWA_ENABLED
COPY frontend/package.json frontend/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY frontend/ ./
RUN npm run build

# Python 3.14.10 (security maintenance), immutable multi-platform image digest.
FROM python:3.14-slim@sha256:af8a5aa14780025dbfbcfbc81bd8a91ebd87711dd5b0f48ed71090949dd7cb1d AS python-base
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1
ENV PYTHONPATH=/app
COPY --from=ghcr.io/astral-sh/uv:0.11.32@sha256:df4cae8f3a96d175e2e5f992e597550000edbe78fdc2594d5cd8de1a217f504c /uv /uvx /bin/
# Compile the pinned Pillow security fix outside the runtime image.
FROM python-base AS backend-deps
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential pkg-config libjpeg62-turbo-dev zlib1g-dev libwebp-dev \
    libfreetype-dev liblcms2-dev libopenjp2-7-dev libtiff-dev libavif-dev libraqm-dev \
    && rm -rf /var/lib/apt/lists/*
COPY pyproject.toml uv.lock ./
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --locked --no-default-groups --extra backend --no-install-project

FROM python-base
# OS security updates use a reviewed base-image digest or explicitly pinned package versions;
# do not add a mutable apt-get upgrade because it breaks source-to-image reproducibility.
# shortcut: apt package versions remain repository-resolved; use a dated Debian snapshot only
# if byte-for-byte replay of OS package installation becomes a requirement.
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        libjpeg62-turbo libwebp7 libwebpdemux2 libwebpmux3 libfreetype6 liblcms2-2 \
        libopenjp2-7 libtiff6 libavif16 libraqm0 \
        fonts-dejavu-core \
        libbrotli1=1.1.0-2+deb13u1 \
        libexpat1 \
        libgssapi-krb5-2=1.21.3-5+deb13u2 \
        libk5crypto3=1.21.3-5+deb13u2 \
        libkrb5-3=1.21.3-5+deb13u2 \
        libkrb5support0=1.21.3-5+deb13u2 \
        libc-bin=2.41-12+deb13u6 \
        libc6=2.41-12+deb13u6 \
        login.defs=1:4.17.5-0+deb13u1 \
        passwd=1:4.17.5-0+deb13u1 \
        libssl3t64=3.5.10-1~deb13u1 \
        libzstd1=1.5.7+dfsg-1+deb13u1 \
        openssl=3.5.10-1~deb13u1 \
        openssl-provider-legacy=3.5.10-1~deb13u1 \
        libseccomp2 \
        libgl1 \
        tesseract-ocr \
        tesseract-ocr-eng \
        tesseract-ocr-rus \
        zlib1g=1:1.3.dfsg+really1.3.1-1+deb13u1 \
    && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' libbrotli1)" ge "1.1.0-2+deb13u1" \
    && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' libexpat1)" ge "2.9.0-1~deb13u1" \
    && rm -rf /var/lib/apt/lists/*
COPY pyproject.toml uv.lock ./
COPY --from=backend-deps /app/.venv /app/.venv
RUN .venv/bin/python -c "from PIL import features; required = {'jpg', 'webp', 'freetype2', 'zlib'}; missing = {f for f in required if not features.check(f)}; assert not missing, missing"
# The application runs from the locked venv; remove vulnerable build tooling inherited from the base image.
RUN python -m pip uninstall --yes pip setuptools wheel
ENV PATH="/app/.venv/bin:$PATH"
COPY scripts/fetch_rapidocr_models.py /app/scripts/fetch_rapidocr_models.py
COPY scripts/connection_budget_preflight.py scripts/trusted_runtime_collector.py /app/scripts/
RUN python /app/scripts/fetch_rapidocr_models.py --output /opt/rapidocr/models
RUN useradd --create-home --uid 10001 appuser
RUN chmod 0555 /opt/rapidocr/models \
    && chmod 0444 /opt/rapidocr/models/*.onnx
COPY --chown=appuser:appuser backend/assets/ ./assets/
COPY --chown=appuser:appuser backend/alembic/ ./alembic/
COPY --chown=appuser:appuser backend/fitminiapp_api/ ./fitminiapp_api/
COPY --chown=appuser:appuser backend/alembic.ini backend/docker-entrypoint.sh backend/worker-entrypoint.sh backend/setup-entrypoint.sh ./
COPY --chown=appuser:appuser scripts/check_deployment.py /app/scripts/check_deployment.py
COPY --from=frontend-build --chown=appuser:appuser /frontend/dist /app/frontend-dist
COPY --from=frontend-build --chown=appuser:appuser /frontend/src/content/publicContent.json /app/frontend-dist/publicContent.json
RUN chmod +x /app/docker-entrypoint.sh /app/worker-entrypoint.sh /app/setup-entrypoint.sh
RUN install -d -m 0700 -o appuser -g appuser /var/lib/yfc-progress
USER appuser
CMD ["/app/docker-entrypoint.sh"]
