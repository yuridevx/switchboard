#!/bin/bash
# Счёт остановок по истории флота (только чтение, с 11 дек.): bash pull.sh <папка>; затем LAB_DIR=<папка> node ex.mjs && node recheck.mjs …
#   recheck — доли причин · life — чем кончились ожидания · told — сколько раз сказали о свободном · rings — кольца ссылок
#   sim3 (PROFILES=<папка репозитория ролей>) — прогон нового правила по истории · eval (после sim3) — через сколько оно назвало бы каждую остановку
# Время — toUnixTimestamp64Milli (UTC); напечатанное сервером `at` — по Берлину, на час больше.
cd "$1" || exit 1
J(){ ssh hub 'clickhouse-client --database switchboard_prod --format JSONEachRow'; }
S="at>='2026-12-11'"
J > act.jsonl <<Q
SELECT session s, toUInt32(toUnixTimestamp(toStartOfMinute(at))/60) m, max(kind='in') i, max(kind='out') o, max(kind='tool') t, max(kind='end') e, anyIf(project,kind='out' AND project!='') p FROM sb2_talk WHERE $S AND NOT JSONHas(data,'under') GROUP BY s,m ORDER BY s,m
Q
J > ends.jsonl <<Q
SELECT session s, toUnixTimestamp64Milli(at) ts FROM sb2_talk WHERE kind='end' AND $S ORDER BY s, at, seq
Q
J > ins.jsonl <<Q
SELECT session s, toUnixTimestamp64Milli(at) ts, JSONExtractString(data,'from') f, JSONExtractString(JSONExtractRaw(data,'tag'),'kind') k, substring(text,1,700) x FROM sb2_talk WHERE kind='in' AND $S AND NOT JSONHas(data,'under') ORDER BY s, at, seq
Q
J > tickets.jsonl <<Q
SELECT toUnixTimestamp64Milli(at) ts, kind, substring(text,1,400) x, data d FROM sb2_log WHERE file='workshop' AND msg='ticket' ORDER BY at
Q
J > hostev.jsonl <<Q
SELECT session s, toUnixTimestamp64Milli(at) ts, msg, substring(text,1,160) x, substring(data,1,300) d FROM sb2_log WHERE part='host' AND $S AND msg IN ('launch','stop','remove','session_failed','update','open') ORDER BY at
Q
J > bd.jsonl <<Q
SELECT session s, toUnixTimestamp64Milli(at) ts, JSONExtractRaw(data,'parts') p FROM sb2_talk WHERE $S AND kind='out' AND (data LIKE '%board_do"%' OR data LIKE '%role_knock"%') ORDER BY at
Q
J > res.jsonl <<Q
SELECT JSONExtractString(data,'id') id, substring(text,1,400) x FROM sb2_talk WHERE $S AND kind='tool' AND (text LIKE '%-w%"state"%' OR text LIKE '%"state"%-w%' OR text LIKE '%{"id":"%-w%' OR text LIKE '%{"at":%' OR text LIKE '%bad_input%' OR text LIKE '%no_fact%' OR text LIKE '%not_yours%')
Q
J > mentions.jsonl <<Q
SELECT session w, toUnixTimestamp64Milli(at) ts, arrayDistinct(extractAll(text, '(?:новый на доске «[^»]*»: |свободный |держишь |твой |стук от [^:]* о )([a-z0-9]+-w[0-9]+)')) t FROM sb2_talk WHERE kind='in' AND $S AND JSONExtractString(JSONExtractRaw(data,'tag'),'kind')='wake' AND length(t)>0 ORDER BY at
Q
