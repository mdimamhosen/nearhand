#!/bin/sh
# Builds the macOS input helper. Needs only the Xcode Command Line Tools.
set -eu
cd "$(dirname "$0")"
if [ "$(uname)" != "Darwin" ]; then
  echo "The input helper is macOS-only in M0. Skipping."
  exit 0
fi
mkdir -p build
swiftc -O -o build/nearhand-input mac/inject.swift
echo "Built native/input/build/nearhand-input"
