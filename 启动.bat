@echo off
chcp 65001 >nul
title 试错娱乐场
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo 这台电脑上还没有 Node.js。请到 https://nodejs.org 下载 LTS 版，装好后再双击一次。
  pause
  exit /b 1
)
node scripts\launch.mjs %*
if errorlevel 1 pause
