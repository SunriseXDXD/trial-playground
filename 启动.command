#!/bin/bash
cd "$(dirname "$0")" || exit 1
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
if ! command -v node >/dev/null; then
  echo "这台电脑上还没有 Node.js。请到 https://nodejs.org 下载 LTS 版，装好后再双击一次。"
  read -r -p "按回车关闭。"
  exit 1
fi
node scripts/launch.mjs "$@" || read -r -p "按回车关闭。"
