# syntax=docker/dockerfile:1@sha256:ecfaec9ed6d810b56388c508f4121597bfbba70d41a6dfeee4d8cad5f295fc32

# The digest pins the amd64 Python 3.13 Alpine base for the bounded worker.
FROM python:3.13-alpine@sha256:d76f585fb0d5107dd47143da5e61554fd9cae656a30f3470f815cb8475769b6a

# Pin Alpine security updates independently of the immutable base image.
RUN set -eux; \
    cd /tmp; \
    wget -q https://dl-cdn.alpinelinux.org/alpine/v3.24/main/x86_64/busybox-1.37.0-r34.apk; \
    wget -q https://dl-cdn.alpinelinux.org/alpine/v3.24/main/x86_64/busybox-binsh-1.37.0-r34.apk; \
    wget -q https://dl-cdn.alpinelinux.org/alpine/v3.24/main/x86_64/ssl_client-1.37.0-r34.apk; \
    wget -q https://dl-cdn.alpinelinux.org/alpine/v3.24/main/x86_64/libcrypto3-3.5.10-r0.apk; \
    wget -q https://dl-cdn.alpinelinux.org/alpine/v3.24/main/x86_64/libssl3-3.5.10-r0.apk; \
    wget -q https://dl-cdn.alpinelinux.org/alpine/v3.24/main/x86_64/sqlite-libs-3.54.1-r1.apk; \
    echo '2e1cdc1b658f482e97ce8d58edea938e3673f6a2bea9055d12db7166948181ef  busybox-1.37.0-r34.apk' | sha256sum -c -; \
    echo '75f91880569d1342c8a88fb053892e9b549eca0343dd87b9f121a40e7d8c0a88  busybox-binsh-1.37.0-r34.apk' | sha256sum -c -; \
    echo 'c597b511431c129f2e3b942560e345da52a7bfcb800dd89082b6a9b75224e66e  ssl_client-1.37.0-r34.apk' | sha256sum -c -; \
    echo '4d83ddbbfb98473a7a203abcef0388a1ded210d9e08d9605cc3efb1f5904c817  libcrypto3-3.5.10-r0.apk' | sha256sum -c -; \
    echo 'f854b75592662f5cf4057386deda2af70b88cf24c688ab516c45bb08039534a4  libssl3-3.5.10-r0.apk' | sha256sum -c -; \
    echo '62a785ac27234323eff314f85dde8ab5f90b5a85874d7823e796707a77b209e5  sqlite-libs-3.54.1-r1.apk' | sha256sum -c -; \
    apk add --no-network --no-cache ./sqlite-libs-3.54.1-r1.apk ./busybox-1.37.0-r34.apk ./busybox-binsh-1.37.0-r34.apk ./ssl_client-1.37.0-r34.apk ./libcrypto3-3.5.10-r0.apk ./libssl3-3.5.10-r0.apk; \
    rm -f ./sqlite-libs-3.54.1-r1.apk ./busybox-1.37.0-r34.apk ./busybox-binsh-1.37.0-r34.apk ./ssl_client-1.37.0-r34.apk ./libcrypto3-3.5.10-r0.apk ./libssl3-3.5.10-r0.apk

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PYTHONPATH=/opt/hermes \
    HERMES_HOME=/opt/data \
    HERMES_ENABLE_PROJECT_PLUGINS=0 \
    HERMES_RUNTIME_UPSTREAM_TAG=v2026.8.31 \
    HERMES_RUNTIME_UPSTREAM_COMMIT=29112bef099274229cadff79cdff7bf7b99c4b77

WORKDIR /opt/hermes

COPY requirements.lock /tmp/requirements.lock
RUN python -m pip install --no-cache-dir --only-binary=:all: --require-hashes --requirement /tmp/requirements.lock

COPY editorial_worker.py EDITORIAL_STYLE_PROMPT.txt config.schema.json hermes-provenance.json license_bundle.py ./
COPY LICENSES /opt/licenses-source/

# Generate license/NOTICE evidence while the exact locked distributions and APK database exist.
RUN python /opt/hermes/license_bundle.py \
        --output /opt/licenses \
        --lock /tmp/requirements.lock \
        --source-manifest /opt/licenses-source/package-license-inventory.json \
        --upstream-license /opt/licenses-source/HERMES-LICENSE \
        --apk-database /lib/apk/db/installed \
    && python -m pip uninstall --yes pip setuptools wheel \
    && rm -rf /opt/licenses-source /opt/hermes/license_bundle.py /tmp/requirements.lock /root/.cache \
    && addgroup -S -g 10000 hermes \
    && adduser -S -D -H -u 10000 -G hermes -s /sbin/nologin hermes \
    && mkdir --parents /opt/data \
    && chown hermes:hermes /opt/data \
    && chmod 0700 /opt/data \
    && chmod -R a=rX /opt/licenses \
    && rm -f /bin/sh /bin/ash /bin/busybox /usr/bin/busybox /sbin/apk /usr/sbin/apk /usr/bin/apk

VOLUME ["/opt/data"]
USER 10000:10000
ENTRYPOINT ["python", "/opt/hermes/editorial_worker.py"]
