# syntax=docker/dockerfile:1@sha256:ecfaec9ed6d810b56388c508f4121597bfbba70d41a6dfeee4d8cad5f295fc32

# Discovery is a stdlib-only image.  It shares the pinned immutable
# Python/Alpine base with the editorial worker but has no worker/provider code.
FROM python:3.13-alpine@sha256:d76f585fb0d5107dd47143da5e61554fd9cae656a30f3470f815cb8475769b6a

# Pin Alpine security updates independently of the immutable base image.
RUN set -eux; \
    cd /tmp; \
    wget -q https://dl-cdn.alpinelinux.org/alpine/v3.24/main/x86_64/busybox-1.37.0-r32.apk; \
    wget -q https://dl-cdn.alpinelinux.org/alpine/v3.24/main/x86_64/busybox-binsh-1.37.0-r32.apk; \
    wget -q https://dl-cdn.alpinelinux.org/alpine/v3.24/main/x86_64/ssl_client-1.37.0-r32.apk; \
    wget -q https://dl-cdn.alpinelinux.org/alpine/v3.24/main/x86_64/libcrypto3-3.5.10-r0.apk; \
    wget -q https://dl-cdn.alpinelinux.org/alpine/v3.24/main/x86_64/libssl3-3.5.10-r0.apk; \
    wget -q https://dl-cdn.alpinelinux.org/alpine/v3.24/main/x86_64/sqlite-libs-3.54.1-r0.apk; \
    echo '5aa726009dd00e4b0f07cc78b8ed7310c02dd628e2cc093cd8d2af577538b88b  busybox-1.37.0-r32.apk' | sha256sum -c -; \
    echo 'd07c503fd58968b3246c37a03084f053e58aaa81e7317a89983e603e93c30b8b  busybox-binsh-1.37.0-r32.apk' | sha256sum -c -; \
    echo '4e3079af6bfb7ff406283fca446100744543defdbae4baa61b1787028e4d7739  ssl_client-1.37.0-r32.apk' | sha256sum -c -; \
    echo '4d83ddbbfb98473a7a203abcef0388a1ded210d9e08d9605cc3efb1f5904c817  libcrypto3-3.5.10-r0.apk' | sha256sum -c -; \
    echo 'f854b75592662f5cf4057386deda2af70b88cf24c688ab516c45bb08039534a4  libssl3-3.5.10-r0.apk' | sha256sum -c -; \
    echo 'af2609a06b57442f410b6e49d8037243d6fd4a5d9810449ba29f7f00383217a9  sqlite-libs-3.54.1-r0.apk' | sha256sum -c -; \
    apk add --no-network --no-cache ./sqlite-libs-3.54.1-r0.apk ./busybox-1.37.0-r32.apk ./busybox-binsh-1.37.0-r32.apk ./ssl_client-1.37.0-r32.apk ./libcrypto3-3.5.10-r0.apk ./libssl3-3.5.10-r0.apk; \
    rm -f ./sqlite-libs-3.54.1-r0.apk ./busybox-1.37.0-r32.apk ./busybox-binsh-1.37.0-r32.apk ./ssl_client-1.37.0-r32.apk ./libcrypto3-3.5.10-r0.apk ./libssl3-3.5.10-r0.apk

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONPATH=/opt/hermes \
    HERMES_DISCOVERY_DEFINITIONS=/opt/hermes/config/source-definitions.json

WORKDIR /opt/hermes

COPY discovery_runner.py hermes_health.py hermes-discovery-provenance.json license_bundle.py requirements.lock ./
COPY source-definitions.schema.json /opt/hermes/config/source-definitions.schema.json
COPY LICENSES /opt/licenses-source/

RUN python /opt/hermes/license_bundle.py \
        --output /opt/licenses \
        --manifest /opt/licenses-source/package-license-inventory.json \
        --apk-database /lib/apk/db/installed \
    && python -m pip uninstall --yes pip setuptools wheel \
    && rm -rf /opt/licenses-source /opt/hermes/license_bundle.py /tmp/* /root/.cache \
    && addgroup -S -g 10000 hermes \
    && adduser -S -D -H -u 10000 -G hermes -s /sbin/nologin hermes \
    && mkdir --parents /opt/data /opt/hermes/config \
    && chown hermes:hermes /opt/data \
    && chmod 0700 /opt/data \
    && chmod -R a=rX /opt/licenses /opt/hermes \
    && rm -f /bin/sh /bin/ash /bin/busybox /usr/bin/busybox /sbin/apk /usr/sbin/apk /usr/bin/apk

VOLUME ["/opt/data"]
USER 10000:10000
ENTRYPOINT ["python", "/opt/hermes/discovery_runner.py"]
