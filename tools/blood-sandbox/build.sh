#!/bin/sh
# Builds the Blood FX sandbox into ../../blood-sandbox/ (served by server.js at
# /blood-sandbox/). Its own dependencies live in tools/blood-sandbox/node_modules.
#   cd tools/blood-sandbox && npm install && sh build.sh
set -e
cd "$(dirname "$0")"
OUT=../../blood-sandbox
mkdir -p "$OUT"
npx esbuild src/main.tsx --bundle --minify --format=iife --target=es2020 \
  --jsx=automatic --loader:.ts=ts --loader:.tsx=tsx --define:process.env.NODE_ENV='"production"' \
  --external:'*.css' --outfile="$OUT/app.js"
npx @tailwindcss/cli -i src/index.css -o "$OUT/app.css" --minify
cp index.html "$OUT/index.html"
echo "built $OUT"
