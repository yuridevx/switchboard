s() { sed 's/\x1b\[[0-9;]*m//g' | grep -v "✓" | tail -$1; }
for p in protocol platform services host web web2; do echo "== $p"; npx tsc --noEmit -p $p | head -5; done
(cd host && npx vitest run --silent=true 2>&1 | s 60)
(cd services && npx vitest run --silent=true 2>&1 | s 50)
(cd platform && npx vitest run --silent=true 2>&1 | s 20)
(cd protocol && npx vitest run --silent=true 2>&1 | s 20)
(cd web && npx vitest run --maxWorkers=6 --silent=true 2>&1 | s 40)
npm run -s gate 2>&1 | tail; npm run -s lint 2>&1 | grep -A4 " x "
node --test tools/*/*.test.mjs 2>&1 | grep -A15 "^✖\|^ℹ"
export PATH=$PATH:/usr/local/go/bin; cd keeper && gofmt -l .; go vet ./... && go test ./... 2>&1 | tail -20
