FROM alpine:3.21

ARG XRAY_VERSION=26.11.9
ARG TARGETARCH

RUN apk add --no-cache python3 openssl curl unzip ca-certificates

RUN set -eu; \
    case "${TARGETARCH:-amd64}" in \
      amd64) ARCH="64" ;; \
      arm64) ARCH="arm64-v8a" ;; \
      *) echo "Unsupported arch: ${TARGETARCH}" >&2; exit 1 ;; \
    esac; \
    URL="https://github.com/XTLS/Xray-core/releases/download/v${XRAY_VERSION}/Xray-linux-${ARCH}.zip"; \
    curl -fsSL "$URL" -o /tmp/xray.zip; \
    mkdir -p /usr/local/share/xray; \
    unzip -q /tmp/xray.zip xray geoip.dat geosite.dat -d /tmp/xray-unpack; \
    mv /tmp/xray-unpack/xray /usr/local/bin/xray; \
    mv /tmp/xray-unpack/geoip.dat /usr/local/share/xray/geoip.dat; \
    mv /tmp/xray-unpack/geosite.dat /usr/local/share/xray/geosite.dat; \
    chmod +x /usr/local/bin/xray; \
    rm -rf /tmp/xray.zip /tmp/xray-unpack

WORKDIR /app
COPY agent.py /app/agent.py

VOLUME ["/data"]
ENTRYPOINT ["python3", "/app/agent.py"]
