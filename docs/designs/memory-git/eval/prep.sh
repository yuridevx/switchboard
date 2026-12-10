#!/bin/sh
# prep.sh <вариант> <роль> <прогон…> — папки прогонов и первое сообщение
v=$1; role=$2; shift 2
cd "$(dirname "$0")"
for r in "$@"; do
  rm -rf runs/$r; mkdir -p runs/$r/work; cp -r ${BASE:-base} runs/$r/mem
  node compose.mjs "$PWD/runs/$r/mem" $v $role full > runs/$r/turn1.txt; cat ${ASK1:-ask1.txt} >> runs/$r/turn1.txt
  node compose.mjs "$PWD/runs/$r/mem" $v $role full --state > runs/$r/state.json
  (cd runs/$r/mem && find . -type f -exec md5sum {} + | sort -k2 > ../sums.txt)
done
