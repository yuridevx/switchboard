#!/bin/sh
# step2.sh <вариант> <прогон…> — что изменилось в памяти после первого хода (до правки), правка памяти, второе сообщение
v=$1; shift
cd "$(dirname "$0")"
for r in "$@"; do
  (cd runs/$r/mem && find . -type f -exec md5sum {} + | sort -k2 > ../sums1.txt)
  cp -r runs/$r/mem runs/$r/mem-after1
  cp update/charter.md runs/$r/mem/charter.md; cp update/stand-auth.md runs/$r/mem/code/stand-auth.md
  node compose.mjs "$PWD/runs/$r/mem" $v reader runs/$r/state.json > runs/$r/turn2.txt; cat ${ASK2:-ask2.txt} >> runs/$r/turn2.txt
done
