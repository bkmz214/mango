#!/usr/bin/env bash
# Rust toolchain, temp dirs and MSVC/SDK search paths (sandbox-safe locations)
export RUSTUP_HOME="C:/Users/bkmz214/Desktop/deep/.rust/rustup"
export CARGO_HOME="C:/Users/bkmz214/Desktop/deep/.rust/cargo"
export PATH="$CARGO_HOME/bin:$PATH"
export TEMP="C:/Users/bkmz214/Desktop/deep/.tmp/rtemp"
export TMP="$TEMP"
export TMPDIR="$TEMP"
mkdir -p "$TEMP"

MSVC='C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Tools\MSVC\14.44.35207'
SDK='C:\Program Files (x86)\Windows Kits\10'
SDKVER='10.0.26100.0'
export LIB="$MSVC\lib\x64;$SDK\Lib\$SDKVER\ucrt\x64;$SDK\Lib\$SDKVER\um\x64"
export INCLUDE="$MSVC\include;$SDK\Include\$SDKVER\ucrt;$SDK\Include\$SDKVER\shared;$SDK\Include\$SDKVER\um"
