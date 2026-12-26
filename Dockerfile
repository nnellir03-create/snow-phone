FROM node:24.13.0-bookworm-slim@sha256:4660b1ca8b28d6d1906fd644abe34b2ed81d15434d26d845ef0aced307cf4b6f AS node
FROM python:3.12.10-slim-bookworm@sha256:fd95fa221297a88e1cf49c55ec1828edd7c5a428187e67b5d1805692d11588db AS base
COPY --from=node /usr/local/bin/node /usr/local/bin/node
RUN test "$(uname -m)" = x86_64 && node -v && python -V

FROM base AS ob
WORKDIR /ob
COPY ob.tar /tmp/
RUN echo '9c58d4022b8dc5bc38b54ff093430dbb0250076e785544d62e1e7516a30afba2  /tmp/ob.tar' | sha256sum -c - && tar xf /tmp/ob.tar src requirements.lock.txt LICENSE NOTICE.md VERSION && test "$(cat src/VERSION)" = 3.6.14 && python -m venv /venv && /venv/bin/pip install --no-cache-dir --require-hashes -r requirements.lock.txt && /venv/bin/pip check && echo OB_PEAK=$(cat /sys/fs/cgroup/memory.peak)

FROM node AS sp
WORKDIR /app
COPY sp.tar /tmp/
RUN echo '07d00c04640eb508442f98915d23063793545393b7c2f88ee95beaa933fa83d8  /tmp/sp.tar' | sha256sum -c - && tar xf /tmp/sp.tar && npm install -g npm@11.20.0 && npm ci --omit=dev --no-audit && npm run music:install && npm --prefix server ci --no-audit && npm --prefix server run build && npm --prefix server prune --omit=dev --no-audit && echo SP_PEAK=$(cat /sys/fs/cgroup/memory.peak)

FROM base
LABEL org.opencontainers.image.revision="ce2aa65d8dc9e8e0cdab0b4ee7b36d2426706be7" app.ob.revision="115d831d979bf67efc7150f976e2cb34c333c935"
COPY --from=ob /ob /ob
COPY --from=ob /venv /venv
WORKDIR /app
COPY --from=sp /app/ /app/
COPY deploy/check-config.mjs deploy/start.py deploy/health.mjs /app/deploy/
RUN mkdir -m 700 /state && chown 10001:10001 /state
ENV HOME=/state/home TMPDIR=/tmp PYTHONDONTWRITEBYTECODE=1 PYTHONUTF8=1 NODE_ENV=production SNOW_PHONE_BUSINESS_ROOT=/state/business SNOW_PHONE_MEMORY_ROOT=/state/memory SNOW_PHONE_OB_SERVER=/ob/src/server.py SNOW_PHONE_OB_PYTHON=/venv/bin/python
USER 10001:10001
STOPSIGNAL SIGTERM
HEALTHCHECK --interval=15s --timeout=5s --retries=3 --start-period=60s CMD ["node","deploy/health.mjs"]
ENTRYPOINT ["python","/app/deploy/start.py"]
CMD ["serve"]
