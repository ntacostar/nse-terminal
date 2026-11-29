#!/usr/bin/env bash
# Prepare wrangler: find (or create once) the KV namespace and write its id into wrangler.toml.
set -euo pipefail
npm i -g wrangler@4 >/dev/null 2>&1
ID=$(wrangler kv namespace list 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const l=JSON.parse(s.slice(s.indexOf("[")));const n=l.find(x=>x.title==="nse-terminal-store");process.stdout.write(n?n.id:"")}catch(e){}})')
if [ -z "$ID" ]; then
  wrangler kv namespace create nse-terminal-store >/tmp/kv.txt 2>&1 || true
  ID=$(grep -oE '[0-9a-f]{32}' /tmp/kv.txt | head -1)
fi
[ -n "$ID" ] || { echo "Could not find or create the KV namespace"; cat /tmp/kv.txt; exit 1; }
sed -i "s/__KV_ID__/$ID/" wrangler.toml
echo "KV namespace: $ID"
