# The load test client. It holds nothing but run.mjs, and needs no mounted files:
#   docker build -t leetkob-load load
#   docker run --rm -e BASE_URL=https://leetkob.site -e TA_PASSWORD=... -e STUDENT_PASSWORD=... leetkob-load
FROM node:24-alpine
WORKDIR /load
COPY run.mjs .
USER node
ENTRYPOINT ["node", "run.mjs"]
