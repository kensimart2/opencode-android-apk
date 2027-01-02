#!/usr/bin/env bash
# Build the CPNK-themed Rune web client (wasm32) from the pinned upstream
# commit + patches/rune-cpnk-theme.patch, and pack it as rune-web.tar.gz
# with the same layout the Zar-Manah bundle ships (files at tar root).
#
# This is a faithful bash translation of upstream scripts/web.ps1
# (release build, no serve): same cargo args, wasm-bindgen, wasm-opt -Oz,
# guest-module builds (mermaid/spell), staging copies, node packaging
# steps (web-warm/web-i18n/web-icons/web-page) and the Brotli pass.
# Size-budget enforcement from web.ps1 is intentionally omitted (sizes
# are printed instead); everything functional is kept identical.
set -euo pipefail
shopt -s nullglob

UPSTREAM_SHA="${RUNE_UPSTREAM_SHA:-2f3114d433a17e55a5221431f8d2b3cc1d746713}"
UPSTREAM_REPO="${RUNE_UPSTREAM_REPO:-https://github.com/anomalyco/opencode-rune.git}"
PATCH_FILE="${RUNE_THEME_PATCH:-patches/rune-cpnk-theme.patch}"
EXTRA_PATCH_FILE="${RUNE_EXTRA_PATCH:-patches/rune-cpnk-empty-state.patch}"
LIGHT_PATCH_FILE="${RUNE_LIGHT_PATCH:-patches/rune-cpnk-light-default.patch}"
DESKTOP_PATCH_FILE="${RUNE_DESKTOP_PATCH:-patches/rune-cpnk-desktop.patch}"
MOTION_PATCH_FILE="${RUNE_MOTION_PATCH:-patches/rune-cpnk-motion.patch}"
WORK="${RUNE_WORK_DIR:-rune-upstream}"
OUT_TAR="${RUNE_OUT_TAR:-rune-web-cpnk.tar.gz}"
ROOT="$(pwd)"
case "$WORK" in /*) ABS_WORK="$WORK" ;; *) ABS_WORK="$ROOT/$WORK" ;; esac
case "$OUT_TAR" in /*) ABS_OUT="$OUT_TAR" ;; *) ABS_OUT="$ROOT/$OUT_TAR" ;; esac
SEP="$(printf '\037')"

command -v cargo >/dev/null || { echo "error: cargo not found (install Rust 1.99.1 + wasm32-unknown-unknown target)"; exit 1; }
command -v node >/dev/null || { echo "error: node not found"; exit 1; }
NODE_MAJOR="$(node --version | sed -E 's/^v([0-9]+).*/\1/')"
[ "$NODE_MAJOR" -ge 18 ] || { echo "error: need Node.js >= 18 (have $(node --version))"; exit 1; }

# --- Fetch pinned upstream + apply CPNK theme patch -------------------------
mkdir -p "$(dirname "$ABS_WORK")"
if [ ! -d "$ABS_WORK/.git" ]; then
  git init -q "$ABS_WORK"
  git -C "$ABS_WORK" remote add origin "$UPSTREAM_REPO"
fi
git -C "$ABS_WORK" fetch --depth 1 origin "$UPSTREAM_SHA"
git -C "$ABS_WORK" checkout -q -f "$UPSTREAM_SHA"
git -C "$ABS_WORK" apply "$ROOT/$PATCH_FILE"
if [ -f "$ROOT/$EXTRA_PATCH_FILE" ]; then
  git -C "$ABS_WORK" apply "$ROOT/$EXTRA_PATCH_FILE"
  echo "applied extra CPNK patch: $EXTRA_PATCH_FILE"
fi
if [ -f "$ROOT/$LIGHT_PATCH_FILE" ]; then
  git -C "$ABS_WORK" apply "$ROOT/$LIGHT_PATCH_FILE"
  echo "applied extra CPNK patch: $LIGHT_PATCH_FILE"
fi
if [ -f "$ROOT/$DESKTOP_PATCH_FILE" ]; then
  git -C "$ABS_WORK" apply "$ROOT/$DESKTOP_PATCH_FILE"
  echo "applied extra CPNK patch: $DESKTOP_PATCH_FILE"
fi
if [ -f "$ROOT/$MOTION_PATCH_FILE" ]; then
  git -C "$ABS_WORK" apply "$ROOT/$MOTION_PATCH_FILE"
  echo "applied extra CPNK patch: $MOTION_PATCH_FILE"
fi
echo "upstream $UPSTREAM_SHA + CPNK theme patch ready in $ABS_WORK"

cd "$ABS_WORK"

# --- Main wasm build (web.ps1 Invoke-WebCargo flags) ------------------------
CARGO_HOME_DIR="${CARGO_HOME:-$HOME/.cargo}"
SYSROOT="$(rustc --print sysroot)"
unset RUSTFLAGS CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUSTFLAGS
unset CARGO_PROFILE_RELEASE_OPT_LEVEL CARGO_PROFILE_RELEASE_LTO \
      CARGO_PROFILE_RELEASE_CODEGEN_UNITS CARGO_PROFILE_RELEASE_DEBUG \
      CARGO_PROFILE_RELEASE_STRIP CARGO_PROFILE_RELEASE_INCREMENTAL
export CARGO_ENCODED_RUSTFLAGS="--cfg${SEP}getrandom_backend=\"wasm_js\"${SEP}-C${SEP}target-feature=+simd128${SEP}-C${SEP}link-arg=-zstack-size=2097152${SEP}--remap-path-prefix=$ABS_WORK=/app${SEP}--remap-path-prefix=$CARGO_HOME_DIR/registry/src=/cargo/reg${SEP}--remap-path-prefix=$CARGO_HOME_DIR/git/checkouts=/cargo/git${SEP}--remap-path-prefix=$SYSROOT=/rustc"

cargo build -p opencode-web --lib --target wasm32-unknown-unknown --release \
  --config 'profile.release.package.zeno.opt-level=3' \
  --config 'profile.release.package.rune-paint.opt-level=3' \
  --config 'profile.release.opt-level="z"' \
  --config 'profile.release.lto="fat"' \
  --config 'profile.release.codegen-units=1' \
  --config 'profile.release.debug=0' \
  --config 'profile.release.strip="debuginfo"' \
  --config 'profile.release.incremental=false'

cargo metadata --locked --format-version 1 --filter-platform wasm32-unknown-unknown > target/cpnk-meta.json
META="$ABS_WORK/target/cpnk-meta.json"
TARGET_DIR="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["target_directory"])' "$META")"
WASM="$TARGET_DIR/wasm32-unknown-unknown/release/opencode_web.wasm"
[ -f "$WASM" ] || { echo "error: built wasm not found at $WASM"; exit 1; }

pkg_dir() {
  python3 -c 'import json,sys,os; m=json.load(open(sys.argv[2])); print(os.path.dirname([p for p in m["packages"] if p["name"]==sys.argv[1]][0]["manifest_path"]))' "$1" "$META"
}
pkg_rev_short() {
  python3 -c 'import json,re,sys,os
m=json.load(open(sys.argv[2])); p=[x for x in m["packages"] if x["name"]==sys.argv[1]][0]; s=p.get("source") or ""
mm=re.search(r"#([0-9a-fA-F]{7,40})$", s) or re.search(r"rev=([0-9a-fA-F]{7,40})", s)
if mm: print(mm.group(1)[:12].lower()); sys.exit()
pkgdir=os.path.dirname(p["manifest_path"]); root=os.path.dirname(os.path.dirname(pkgdir))
print(re.sub(r"[^A-Za-z0-9._-]", "_", os.path.basename(root)) or "local")' "$1" "$META"
}

# --- wasm-bindgen (version locked to Cargo.lock) -----------------------------
WANT_BINDGEN="$(awk '/^name = "wasm-bindgen"$/{getline; gsub(/"/,"",$3); print $3; exit}' Cargo.lock)"
HAVE_BINDGEN="$(wasm-bindgen --version 2>/dev/null | awk '{print $2}' || true)"
if [ "$HAVE_BINDGEN" != "$WANT_BINDGEN" ]; then
  echo "installing wasm-bindgen-cli $WANT_BINDGEN (have: ${HAVE_BINDGEN:-none})"
  # Host-built CLI must not inherit the wasm32 rustflags exported above.
  ( unset CARGO_ENCODED_RUSTFLAGS; cargo install wasm-bindgen-cli --version "$WANT_BINDGEN" --locked )
  export PATH="$CARGO_HOME_DIR/bin:$PATH"
fi

NEXT="$ABS_WORK/target/web.next"
rm -rf "$NEXT"
mkdir -p "$NEXT"
wasm-bindgen --target web --out-dir "$NEXT" --out-name app "$WASM"

# --- wasm-opt -Oz (Binaryen pinned exactly like web.ps1) ---------------------
WASM_OPT_BIN=""
if [ -n "${WASM_OPT:-}" ]; then
  [ -x "$WASM_OPT" ] || { echo "error: WASM_OPT '$WASM_OPT' not found/executable"; exit 1; }
  WASM_OPT_BIN="$WASM_OPT"
elif command -v wasm-opt >/dev/null 2>&1; then
  WASM_OPT_BIN="$(command -v wasm-opt)"
else
  BIN_VERSION="version_134.a"
  BIN_SHA256="1d36402f83ccef82f7d53ed5cc4a1f55b73b4e9e141e469397cdcdc33d46f6dd"
  BIN_DIR="$HOME/.cache/binaryen/$BIN_VERSION"
  if [ -x "$BIN_DIR/bin/wasm-opt" ]; then
    WASM_OPT_BIN="$BIN_DIR/bin/wasm-opt"
  elif [ "$(uname -s)" = "Linux" ] && [ "$(uname -m)" = "x86_64" ]; then
    BIN_URL="https://github.com/WebAssembly/binaryen/releases/download/$BIN_VERSION/binaryen-$BIN_VERSION-x86_64-linux.tar.gz"
    BIN_TMP="$(mktemp -d)"
    echo "downloading Binaryen $BIN_VERSION (wasm-opt)..."
    curl -fL --retry 3 -o "$BIN_TMP/binaryen.tar.gz" "$BIN_URL"
    echo "$BIN_SHA256  $BIN_TMP/binaryen.tar.gz" | sha256sum -c -
    mkdir -p "$BIN_TMP/stage"
    tar -xzf "$BIN_TMP/binaryen.tar.gz" --strip-components=1 -C "$BIN_TMP/stage"
    [ -x "$BIN_TMP/stage/bin/wasm-opt" ] || { echo "error: binaryen archive lacks bin/wasm-opt"; exit 1; }
    rm -rf "$BIN_DIR"
    mkdir -p "$(dirname "$BIN_DIR")"
    mv "$BIN_TMP/stage" "$BIN_DIR"
    rm -rf "$BIN_TMP"
    WASM_OPT_BIN="$BIN_DIR/bin/wasm-opt"
  fi
fi

opt_wasm() { # in out extra-flags...
  local src="$1" dst="$2"; shift 2
  if [ -n "$WASM_OPT_BIN" ]; then
    "$WASM_OPT_BIN" -Oz -g --converge "$@" -o "$dst" "$src"
  else
    cp "$src" "$dst"
  fi
}

MAIN_OPT_FLAGS=(--enable-simd --enable-bulk-memory --enable-nontrapping-float-to-int
  --enable-sign-ext --enable-mutable-globals --enable-reference-types
  --enable-multivalue --enable-extended-const --enable-tail-call --enable-exception-handling)
GUEST_OPT_FLAGS=(--enable-bulk-memory --enable-nontrapping-float-to-int
  --enable-sign-ext --enable-mutable-globals --enable-reference-types --enable-multivalue)

if [ -n "$WASM_OPT_BIN" ]; then
  BEFORE=$(stat -c%s "$NEXT/app_bg.wasm")
  opt_wasm "$NEXT/app_bg.wasm" "$NEXT/app_bg.opt.wasm" "${MAIN_OPT_FLAGS[@]}"
  mv "$NEXT/app_bg.opt.wasm" "$NEXT/app_bg.wasm"
  echo "wasm-opt -Oz: $BEFORE -> $(stat -c%s "$NEXT/app_bg.wasm") bytes"
else
  echo "WARNING: wasm-opt unavailable; shipping unoptimized main wasm" >&2
fi

# --- Warming table ------------------------------------------------------------
node scripts/web-warm.mjs "$NEXT/app_bg.wasm" apps/web/warm.txt

# --- Staged assets (mirrors web.ps1 copies) -----------------------------------
mkdir -p "$NEXT/fonts" "$NEXT/spell" "$NEXT/assets" "$NEXT/math"
cp apps/web/fonts/*.woff2 "$NEXT/fonts/"
cp apps/desktop/assets/fonts/CommitMono-*.otf "$NEXT/fonts/"
cp apps/desktop/assets/fonts/*-LICENSE.txt "$NEXT/fonts/" 2>/dev/null || true
cp apps/desktop/assets/fonts/OpenMono-OFL.txt "$NEXT/fonts/" 2>/dev/null || true
cp apps/web/spell/*.aff apps/web/spell/*.dic apps/web/spell/*.LICENSE.txt "$NEXT/spell/"
cp LICENSE THIRD_PARTY_NOTICES.md "$NEXT/"
cp apps/desktop/assets/themes.json "$NEXT/"
cp features/settings/assets/anomaly-brush.svg.body "$NEXT/assets/"
node scripts/web-i18n.mjs "$NEXT/i18n"

KIT_DIR="$(pkg_dir rune-kit-core)"
cp "$KIT_DIR/assets/math/ratex-math.wasm.deflate" "$NEXT/math/"
cp "$KIT_DIR/assets/math/katex-fonts.pack.deflate" "$NEXT/math/"

HIGHLIGHTS_DIR="$(pkg_dir rune-highlights)"
[ -f "$HIGHLIGHTS_DIR/vendor/highlights.wasm" ] || { echo "error: missing highlights.wasm in $HIGHLIGHTS_DIR/vendor"; exit 1; }
cp "$HIGHLIGHTS_DIR/vendor/highlights.wasm" "$NEXT/highlights.wasm"

build_guest() { # manifest targetdir maxmem rune_root
  ( export CARGO_ENCODED_RUSTFLAGS="--remap-path-prefix=$4=/rune${SEP}-C${SEP}link-arg=--max-memory=$3"
    cargo build --locked --release --target wasm32-unknown-unknown --manifest-path "$1" --target-dir "$2" )
}

stage_guest() { # pkgname env_var relmanifest target_subdir maxmem outname artifactname
  local pkgname="$1" envvar="$2" relmanifest="$3" subdir="$4" maxmem="$5" outname="$6" artifact="$7"
  local pkgdir outpath="$NEXT/$outname"
  if [ -n "${!envvar:-}" ]; then
    [ -f "${!envvar}" ] || { echo "error: $envvar '${!envvar}' not found"; exit 1; }
    cp "${!envvar}" "$outpath"; return
  fi
  pkgdir="$(pkg_dir "$pkgname")"
  if [ -f "$pkgdir/assets/$artifact" ]; then
    cp "$pkgdir/assets/$artifact" "$outpath"; return
  fi
  local runeroot rev tdir built
  runeroot="$(dirname "$(dirname "$pkgdir")")"
  rev="$(pkg_rev_short "$pkgname")"
  tdir="$TARGET_DIR/$subdir/$rev"
  built="$tdir/wasm32-unknown-unknown/release/$outname"
  build_guest "$runeroot/$relmanifest" "$tdir" "$maxmem" "$runeroot"
  [ -f "$built" ] || { echo "error: guest build output missing: $built"; exit 1; }
  opt_wasm "$built" "$outpath" "${GUEST_OPT_FLAGS[@]}"
}
stage_guest rune-mermaid MERMAID_WASM tools/mermaid-wasm/Cargo.toml mermaid-wasm 67108864 mermaid_wasm.wasm mermaid.wasm
# stage_guest writes ${artifact} name for prebuilt; normalize guest output name:
[ -f "$NEXT/mermaid.wasm" ] || mv "$NEXT/mermaid_wasm.wasm" "$NEXT/mermaid.wasm"
stage_guest rune-spell SPELL_WASM tools/spell-wasm/Cargo.toml spell-wasm 268435456 spell_wasm.wasm spell.wasm
[ -f "$NEXT/spell.wasm" ] || mv "$NEXT/spell_wasm.wasm" "$NEXT/spell.wasm"

cp -r apps/desktop/assets/sounds "$NEXT/sounds"
cp -r apps/web/pwa/. "$NEXT/"
node scripts/web-icons.mjs "$(pkg_dir rune-theme-opencode)" "$NEXT/icons"
node scripts/web-page.mjs "$NEXT"

# --- Brotli-11 sidecars (same script as web.ps1 release pass) -----------------
cat > target/cpnk-brotli.cjs <<'JS'
const z = require('node:zlib'), fs = require('node:fs'), p = require('node:path');
const root = process.argv[process.argv.length - 1];
const exts = new Set(['.wasm', '.js', '.html', '.json', '.webmanifest', '.otf', '.ttf', '.dic', '.aff', '.md', '.body']);
const text = new Set(['.js', '.html', '.json', '.webmanifest', '.dic', '.aff', '.md', '.body']);
const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(p.join(d, e.name)) : [p.join(d, e.name)]);
let count = 0, raw = 0, packed = 0;
for (const f of walk(root).sort()) {
  const ext = p.extname(f).toLowerCase();
  if (!exts.has(ext)) continue;
  const b = fs.readFileSync(f);
  const mode = text.has(ext) ? z.constants.BROTLI_MODE_TEXT : z.constants.BROTLI_MODE_GENERIC;
  const out = z.brotliCompressSync(b, { params: { [z.constants.BROTLI_PARAM_MODE]: mode, [z.constants.BROTLI_PARAM_QUALITY]: 11, [z.constants.BROTLI_PARAM_SIZE_HINT]: b.length } });
  if (out.length < b.length) { fs.writeFileSync(f + '.br', out); count++; raw += b.length; packed += out.length; }
}
console.log(`web brotli: ${count} files, ${raw} -> ${packed} bytes`);
JS
node target/cpnk-brotli.cjs "$NEXT"

# --- Swap into place + pack ----------------------------------------------------
rm -rf target/web
mv "$NEXT" target/web
echo "app_bg.wasm: $(stat -c%s target/web/app_bg.wasm) bytes raw, $(stat -c%s target/web/app_bg.wasm.br 2>/dev/null || echo none) bytes brotli"
du -sh target/web
tar -czf "$ABS_OUT" -C target/web .
echo "OK: wrote $ABS_OUT ($(stat -c%s "$ABS_OUT") bytes)"
