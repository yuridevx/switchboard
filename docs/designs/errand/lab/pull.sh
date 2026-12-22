#!/bin/bash
# Выгрузка из истории флота (только чтение, 14 суток) для stand.mjs: bash pull.sh <папка>; затем cd <папка> && node …/stand.mjs
cd "$1" || exit 1
J(){ ssh hub 'clickhouse-client --database switchboard_prod --format JSONEachRow'; }
J > tickets.jsonl <<'Q'
SELECT toUnixTimestamp64Milli(at) ts, kind, text, JSONExtractString(data,'project') p, JSONExtractString(data,'ticket') t, JSONExtractString(data,'by') b, JSONExtractString(data,'state') st, JSONExtractString(data,'holder') h, JSONExtractUInt(data,'waits') w, JSONExtractString(data,'outcome') o, JSONExtractString(data,'fact') f FROM sb2_log WHERE file='workshop' AND msg='ticket' ORDER BY at
Q
J > ends.jsonl <<'Q'
SELECT session s, toUnixTimestamp64Milli(at) ts, JSONExtractString(data,'stop') stop FROM sb2_talk WHERE kind='end' AND at>now()-INTERVAL 14 DAY AND NOT JSONHas(data,'under') ORDER BY at
Q
J > ins.jsonl <<'Q'
SELECT session s, toUnixTimestamp64Milli(at) ts, JSONExtractString(data,'from') f, JSONExtractString(JSONExtractRaw(data,'tag'),'kind') k, substring(text,1,600) x FROM sb2_talk WHERE kind='in' AND at>now()-INTERVAL 14 DAY AND NOT JSONHas(data,'under') ORDER BY at
Q
J > reports.jsonl <<'Q'
SELECT session s, toUnixTimestamp64Milli(at) ts, JSONExtractString(data,'to') t, JSONExtractBool(data,'open') open FROM sb2_log WHERE part='host' AND msg='report' AND at>now()-INTERVAL 14 DAY ORDER BY at
Q
J > removes.jsonl <<'Q'
SELECT session s, toUnixTimestamp64Milli(at) ts FROM sb2_log WHERE part='host' AND msg='remove' AND at>now()-INTERVAL 14 DAY ORDER BY at
Q
J > wakes.jsonl <<'Q'
SELECT toUnixTimestamp64Milli(at) ts, kind, JSONExtractString(data,'worker') w, JSONExtractString(data,'role') r, text x FROM sb2_log WHERE file='workshop' AND msg='wake' AND at>now()-INTERVAL 14 DAY ORDER BY at
Q
