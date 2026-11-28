FROM node:24-bookworm-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends g++ util-linux \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --gid 10001 sandbox \
    && useradd --uid 10001 --gid 10001 --no-create-home --shell /usr/sbin/nologin sandbox

COPY sandbox/entrypoint.mjs /opt/leetkob/entrypoint.mjs

USER 10001:10001
WORKDIR /work
ENTRYPOINT ["node", "/opt/leetkob/entrypoint.mjs"]
