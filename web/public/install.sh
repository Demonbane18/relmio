#!/bin/sh

set -eu

node_dist_url="https://nodejs.org/download/release"
temporary_directory=""
terminal_input="/dev/tty"

say() {
  printf 'Relmio installer: %s\n' "$1"
}

fail() {
  printf 'Relmio installer: %s\n' "$1" >&2
  exit 1
}

cd "$HOME" || fail "Could not open your home directory."

platform_name="$(uname -s)" \
  || fail "Could not identify the operating system."
git_bash_windows=0
case "$platform_name" in
  MINGW* | MSYS* | CYGWIN*) git_bash_windows=1 ;;
esac

if ! ( : < "$terminal_input" ) 2>/dev/null; then
  fail "An interactive terminal is required to start Relmio. Run this command from a local terminal."
fi

# On some networks part of all new connections never open. Waiting does not help, a new one does.
download() {
  curl -fsSL \
    --proto '=https' \
    --proto-redir '=https' \
    --max-redirs 0 \
    --connect-timeout 10 \
    --max-time 600 \
    --retry 8 \
    --retry-delay 1 \
    "$1" -o "$2"
}

cleanup() {
  cleanup_status=$?
  if [ -n "$temporary_directory" ] && [ -d "$temporary_directory" ]; then
    for attempt in 1 2 3; do
      if rm -rf -- "$temporary_directory" 2>/dev/null; then
        return "$cleanup_status"
      fi
      if [ "$attempt" -lt 3 ]; then
        sleep 1 2>/dev/null || break
      fi
    done
    say "Temporary installer files remain at \"$temporary_directory\"; you can delete this directory." >&2 || :
  fi
  return "$cleanup_status"
}

# Node.js floors from the security release of 2026-12-09 and, for 26, the JSON.parse fix of
# 2026-12-17 (https://nodejs.org/en/blog/vulnerability).
# Only lines 24 and 26 are reused. Raise both floors with each Node.js security release.
# Prints why a Node.js version cannot be reused, or nothing when it can.
node_version_problem() {
  unrecognized="Installed Node.js reported a version Relmio does not recognize"
  case "$1" in
    v*.*.*) ;;
    *) printf '%s\n' "$unrecognized"; return 0 ;;
  esac
  rest="${1#v}"
  major="${rest%%.*}"
  rest="${rest#*.}"
  minor="${rest%%.*}"
  patch="${rest#*.}"
  for field in "$major" "$minor" "$patch"; do
    case "$field" in
      '' | *[!0-9]*) printf '%s\n' "$unrecognized"; return 0 ;;
    esac
  done
  case "$major" in
    24) floor_minor=24 floor_patch=0 ;;
    26) floor_minor=15 floor_patch=1 ;;
    *)
      printf 'Installed Node.js %s is not Node.js 24 or 26, the release lines Relmio reuses\n' "$1"
      return 0
      ;;
  esac
  if [ "$minor" -gt "$floor_minor" ] \
    || { [ "$minor" -eq "$floor_minor" ] && [ "$patch" -ge "$floor_patch" ]; }; then
    return 0
  fi
  printf 'Installed Node.js %s is older than the patched %s.%s.%s\n' \
    "$1" "$major" "$floor_minor" "$floor_patch"
}

# Reuse only the node program this shell runs, found on an absolute PATH entry, and
# the npx beside it, so npm and Relmio run on the runtime that was checked.
installed_node_problem() {
  case "$1" in
    /*) ;;
    */*) printf '%s\n' "The node command comes from a relative PATH entry"; return 0 ;;
    *) printf '%s\n' "The node command is not a program file"; return 0 ;;
  esac
  if [ ! -f "$1" ] || [ ! -x "$1" ]; then
    printf '%s\n' "The node command is not a program file"
    return 0
  fi
  # bash prints an absolute path even for a relative PATH entry, so match the entry itself.
  case ":$PATH:" in
    *":${1%/*}:"* | *":${1%/*}/:"*) ;;
    *) printf '%s\n' "The node command comes from a relative PATH entry" ;;
  esac
}

if [ "$git_bash_windows" -eq 0 ] && node_path="$(command -v node 2>/dev/null)"; then
  node_problem="$(installed_node_problem "$node_path")"
  if [ -z "$node_problem" ]; then
    installed_node_version="$("$node_path" --version 2>/dev/null || true)"
    node_problem="$(node_version_problem "$installed_node_version")"
  fi
  npx_path="${node_path%/*}/npx"
  if [ -n "$node_problem" ]; then
    say "${node_problem}; using a verified temporary runtime."
  elif [ -f "$npx_path" ] && [ -x "$npx_path" ]; then
    say "Using installed Node.js ${installed_node_version} runtime."
    say "Starting the newest Relmio wizard. Please wait..."
    # npm opens up to 15 connections at once, and some networks stall part of such a burst for
    # half a minute or more. Every installer uses one connection, which npm reuses.
    RELMIO_FOREGROUND_WIZARD=1 \
      "$npx_path" --yes --ignore-scripts --maxsockets=1 relmio@latest < "$terminal_input"
    exit $?
  else
    say "Installed Node.js ${installed_node_version} has no npx in its folder; using a verified temporary runtime."
  fi
fi

command -v curl >/dev/null 2>&1 \
  || fail "curl is required to download the portable runtime."
command -v tar >/dev/null 2>&1 \
  || fail "tar is required to unpack the portable runtime."
command -v awk >/dev/null 2>&1 \
  || fail "awk is required to select the portable runtime."

case "$platform_name" in
  Darwin)
    node_platform="darwin"
    archive_extension="tar.gz"
    ;;
  Linux)
    node_platform="linux"
    archive_extension="tar.gz"
    ;;
  MINGW* | MSYS* | CYGWIN*)
    node_platform="win"
    archive_extension="zip"
    command -v unzip >/dev/null 2>&1 \
      || fail "unzip is required when running from Git Bash."
    winpty_binary="$(command -v winpty)" \
      || fail "winpty is required when running from Git Bash."
    command -v cygpath >/dev/null 2>&1 \
      || fail "cygpath is required when running from Git Bash."
    ;;
  *)
    fail "Unsupported operating system. Use macOS, Linux, WSL, or Git Bash."
    ;;
esac

case "$(uname -m)" in
  arm64 | aarch64)
    node_architecture="arm64"
    ;;
  x86_64 | amd64)
    node_architecture="x64"
    ;;
  *)
    fail "Unsupported CPU architecture. Relmio supports arm64 and x64."
    ;;
esac

umask 077
temporary_directory="$(
  mktemp -d "${TMPDIR:-/tmp}/relmio.XXXXXX"
)" || fail "Could not create a temporary directory."
temporary_directory="$(CDPATH= cd -- "$temporary_directory" && pwd)" \
  || fail "Could not resolve the temporary directory."
trap cleanup EXIT HUP INT TERM

manifest_path="$temporary_directory/SHASUMS256.txt"
manifest_url="$node_dist_url/latest-v24.x/SHASUMS256.txt"

say "[1/4] Installing a temporary Node.js 24 runtime. Please wait; this does not install Node.js system-wide."
say "[2/4] Downloading the official Node.js checksum manifest and runtime. Please wait..."
download "$manifest_url" "$manifest_path" \
  || fail "Could not download the official Node.js checksum manifest."

archive_suffix="-${node_platform}-${node_architecture}.${archive_extension}"
archive_name="$(
  awk -v suffix="$archive_suffix" '
    substr($2, length($2) - length(suffix) + 1) == suffix {
      print $2
      exit
    }
  ' "$manifest_path"
)"

case "$archive_name" in
  node-v24.*"$archive_suffix") ;;
  *)
    fail "The Node.js manifest did not contain a supported runtime."
    ;;
esac
case "$archive_name" in
  *[!A-Za-z0-9._-]*)
    fail "The Node.js manifest returned an invalid filename."
    ;;
esac

expected_checksum="$(
  awk -v filename="$archive_name" '$2 == filename { print $1; exit }' \
    "$manifest_path"
)"
case "$expected_checksum" in
  *[!0-9A-Fa-f]* | '')
    fail "The Node.js manifest returned an invalid checksum."
    ;;
esac
[ "${#expected_checksum}" -eq 64 ] \
  || fail "The Node.js manifest returned an invalid checksum."

version_and_platform="${archive_name#node-}"
node_version="${version_and_platform%%-*}"
case "$node_version" in
  v24.*) ;;
  *)
    fail "The Node.js manifest returned an unexpected version."
    ;;
esac
case "${node_version#v}" in
  *[!0-9.]* | '')
    fail "The Node.js manifest returned an invalid version."
    ;;
esac
[ -z "$(node_version_problem "$node_version")" ] \
  || fail "The Node.js manifest offered $node_version, which is older than the patched 24.24.0."

archive_path="$temporary_directory/$archive_name"
archive_url="$node_dist_url/$node_version/$archive_name"
download "$archive_url" "$archive_path" \
  || fail "Could not download the official Node.js runtime."

say "[3/4] Verifying the Node.js SHA-256 checksum. Please wait..."
if command -v sha256sum >/dev/null 2>&1; then
  actual_checksum="$(sha256sum "$archive_path" | awk '{ print $1 }')"
elif command -v shasum >/dev/null 2>&1; then
  actual_checksum="$(shasum -a 256 "$archive_path" | awk '{ print $1 }')"
else
  fail "sha256sum or shasum is required to verify the Node.js download."
fi

[ "$actual_checksum" = "$expected_checksum" ] \
  || fail "Node.js download checksum did not match; nothing was executed."
say "Verified Node.js download."
say "[4/4] Extracting the verified temporary Node.js 24 runtime. Please wait..."
if [ "$archive_extension" = "zip" ]; then
  unzip -q "$archive_path" -d "$temporary_directory"
  archive_root="${archive_name%.zip}"
  node_binary="$temporary_directory/$archive_root/node.exe"
  npx_cli="$temporary_directory/$archive_root/node_modules/npm/bin/npx-cli.js"
else
  tar -xzf "$archive_path" -C "$temporary_directory"
  archive_root="${archive_name%.tar.gz}"
  node_binary="$temporary_directory/$archive_root/bin/node"
  npx_cli="$temporary_directory/$archive_root/lib/node_modules/npm/bin/npx-cli.js"
fi

[ -x "$node_binary" ] \
  || fail "The verified Node.js archive did not contain its runtime."
[ -f "$npx_cli" ] \
  || fail "The verified Node.js archive did not contain npm."

say "Starting the newest Relmio wizard. Please wait..."
node_directory="${node_binary%/*}"
if [ "$git_bash_windows" -eq 1 ]; then
  node_path_preload="$temporary_directory/relmio-path.cjs"
  printf '%s\n' \
    '"use strict";' \
    'const { delimiter, dirname } = require("node:path");' \
    'const pathKey = Object.keys(process.env).find((name) => name.toLowerCase() === "path");' \
    'const inheritedPath = pathKey ? process.env[pathKey] : "";' \
    'process.env.PATH = `${dirname(process.execPath)}${delimiter}${inheritedPath}`;' \
    > "$node_path_preload" \
    || fail "Could not prepare the temporary Node.js runtime environment for Git Bash."
  portable_path="$node_directory${PATH:+:$PATH}"
  windows_path="$(cygpath --windows --path "$portable_path")" \
    || fail "Could not prepare the temporary Node.js runtime path for Git Bash."
  RELMIO_FOREGROUND_WIZARD=1 \
    MSYS2_ENV_CONV_EXCL="PATH${MSYS2_ENV_CONV_EXCL:+;$MSYS2_ENV_CONV_EXCL}" \
    PATH="$windows_path" \
    "$winpty_binary" "$node_binary" --require "$node_path_preload" "$npx_cli" --yes --ignore-scripts --maxsockets=1 relmio@latest < "$terminal_input"
else
  RELMIO_FOREGROUND_WIZARD=1 \
    PATH="$node_directory${PATH:+:$PATH}" \
    "$node_binary" "$npx_cli" --yes --ignore-scripts --maxsockets=1 relmio@latest < "$terminal_input"
fi
