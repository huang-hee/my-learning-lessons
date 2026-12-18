FROM node:24-alpine
WORKDIR /app
COPY app/ ./
ARG RELEASE=v1
ENV RELEASE=${RELEASE}
USER node
EXPOSE 8080
CMD ["node", "server.mjs"]
