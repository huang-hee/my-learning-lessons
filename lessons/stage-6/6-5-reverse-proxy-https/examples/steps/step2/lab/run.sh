#!/usr/bin/env bash
set -euo pipefail
umask 077

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
temp=$(mktemp -d "${TMPDIR:-/tmp}/mll-b7-05.XXXXXXXX")
suffix=${temp##*.}
upstream_id=
proxy_id=
network_id=

cleanup() {
  if [ -n "$proxy_id" ]; then docker rm -f "$proxy_id" >/dev/null || true; fi
  if [ -n "$upstream_id" ]; then docker rm -f "$upstream_id" >/dev/null || true; fi
  if [ -n "$network_id" ]; then docker network rm "$network_id" >/dev/null || true; fi
  rm -r -- "$temp"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# 只把叶证书与私钥挂给 Nginx。CA 私钥留在临时目录。
mkdir "$temp/edge"
ca="$temp/ca.crt"
openssl req -x509 -newkey rsa:2048 -noenc -days 1 -config /dev/null \
  -subj '/CN=Lesson 6.5 Temporary Root' -addext 'basicConstraints=critical,CA:TRUE,pathlen:0' \
  -addext 'keyUsage=critical,keyCertSign,cRLSign' -keyout "$temp/ca.key" -out "$ca" \
  2>"$temp/openssl.log" || { cat "$temp/openssl.log" >&2; exit 1; }
openssl req -new -newkey rsa:2048 -noenc -config /dev/null -subj '/CN=localhost' \
  -keyout "$temp/edge/server.key" -out "$temp/server.csr" \
  2>"$temp/openssl.log" || { cat "$temp/openssl.log" >&2; exit 1; }
openssl x509 -req -in "$temp/server.csr" -CA "$ca" -CAkey "$temp/ca.key" -CAcreateserial \
  -days 1 -extfile "$root/lab/localhost.ext" -out "$temp/edge/server.crt"
openssl verify -CAfile "$ca" -purpose sslserver -verify_hostname localhost "$temp/edge/server.crt"

network_id=$(docker network create "mll-b7-05-net-$suffix")
upstream_id=$(docker run -d --pull=never --name "mll-b7-05-node-$suffix" \
  --network "$network_id" --network-alias upstream -p 127.0.0.1::8080 \
  --mount "type=bind,src=$root/src,dst=/lab,readonly" -e LAB_BIND=0.0.0.0 \
  node:24-alpine node /lab/server.ts)
proxy_id=$(docker run -d --pull=never --name "mll-b7-05-proxy-$suffix" \
  --network "$network_id" -p 127.0.0.1::8443 \
  --mount "type=bind,src=$root/lab/nginx.conf,dst=/lab/nginx.conf,readonly" \
  --mount "type=bind,src=$temp/edge,dst=/lab-tls,readonly" \
  --entrypoint nginx nginx:stable-alpine -c /lab/nginx.conf -g 'daemon off;')

direct=$(docker port "$upstream_id" 8080/tcp)
edge=$(docker port "$proxy_id" 8443/tcp)
https="https://localhost:${edge##*:}"
for attempt in {1..40}; do
  if curl -sS --noproxy '*' --max-time 1 "http://$direct/" >/dev/null 2>&1 &&
    curl -fsS --noproxy '*' --max-time 1 --cacert "$ca" "$https/ready" >/dev/null 2>&1; then
    break
  fi
  if [ "$attempt" = 40 ]; then
    docker logs "$proxy_id" >&2
    exit 1
  fi
  sleep 0.1
done
docker exec "$proxy_id" nginx -t -c /lab/nginx.conf

node "$root/src/probe.ts" --compare "http://$direct/events" "$https" "$ca"
echo '第 4 幕｜用同一端口验证不受信与名称不匹配'
if node "$root/src/probe.ts" "$https/stream" >"$temp/untrusted.log" 2>&1; then
  echo '预期未提供本次 CA 时拒绝连接' >&2
  exit 1
fi
if node "$root/src/probe.ts" "https://$edge/stream" "$ca" >"$temp/name.log" 2>&1; then
  echo '预期证书名称与 IP 不匹配时拒绝连接' >&2
  exit 1
fi
grep -E 'UNABLE_TO_VERIFY_LEAF_SIGNATURE|UNABLE_TO_GET_ISSUER_CERT_LOCALLY' "$temp/untrusted.log"
grep 'ERR_TLS_CERT_ALTNAME_INVALID' "$temp/name.log"
