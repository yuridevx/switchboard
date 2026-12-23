#!/usr/bin/env bash
# своя база на своём порту: общую базу машины тестов не трогаем
set -u; export CH_MODE=$1 DOWN_MIN=$2 PORT=$3; export CH_NAME=ch-probe-$1 CH_ADDR=http://127.0.0.1:$PORT
docker rm -f $CH_NAME >/dev/null 2>&1
extra=(); [ $CH_MODE = full ] && { docker volume rm ch-full >/dev/null 2>&1; docker volume create --driver local --opt type=tmpfs --opt device=tmpfs --opt o=size=900m,uid=101,gid=101 ch-full >/dev/null; extra=(-v ch-full:/var/lib/clickhouse); }
docker run -d --name $CH_NAME -p 127.0.0.1:$PORT:8123 -e CLICKHOUSE_PASSWORD=box "${extra[@]}" clickhouse/clickhouse-server >/dev/null || exit 1
trap 'docker unpause $CH_NAME >/dev/null 2>&1; docker rm -f $CH_NAME >/dev/null' EXIT
for i in $(seq 60); do curl -sf $CH_ADDR/ping >/dev/null && break; sleep 1; done
SB2_BOX_CH=http://default:box@127.0.0.1:$PORT node tools/box/box.mjs node tools/fleet/probe-base.mjs box cli m1 m2
