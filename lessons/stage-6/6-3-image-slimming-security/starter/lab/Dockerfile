FROM node:22-bookworm AS build
WORKDIR /app
COPY build-policy.mjs policy-versions.json ./
RUN node build-policy.mjs

FROM node:22-bookworm-slim
WORKDIR /app
COPY server.mjs ./
COPY --from=build /app/policy.json ./
USER 1000:1000
CMD ["node", "server.mjs"]
