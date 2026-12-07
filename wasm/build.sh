#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

# 1. Standard WASM build (universal fallback)
wasm-pack build --target web --release --out-dir pkg
cp pkg/npo_wasm_bg.wasm ../public/wasm/npo_wasm_bg.wasm
cp pkg/npo_wasm.js ../public/wasm/npo_wasm.js
echo "WASM base build complete: $(wc -c < pkg/npo_wasm_bg.wasm) bytes (copied to public/wasm/)"

# 2. WASM SIMD (simd128) build for modern browsers
RUSTFLAGS="${RUSTFLAGS:-} -C target-feature=+simd128" \
  wasm-pack build --target web --release --out-name npo_wasm_simd --out-dir pkg-simd
cp pkg-simd/npo_wasm_simd_bg.wasm ../public/wasm/npo_wasm_simd_bg.wasm
cp pkg-simd/npo_wasm_simd.js ../public/wasm/npo_wasm_simd.js
echo "WASM SIMD build complete: $(wc -c < pkg-simd/npo_wasm_simd_bg.wasm) bytes (copied to public/wasm/)"
