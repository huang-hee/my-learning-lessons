#!/usr/bin/env bash
# Maven 本地仓库的指纹：里面有哪些 jar 和 pom。多下载了一个包，指纹就变。
# 只看这两种文件：其余的是下载记录和元数据，每次运行都会改写。
set -euo pipefail

repository="$HOME/.m2/repository"
if [ -d "$repository" ]; then
  cd "$repository"
  find . -type f \( -name '*.jar' -o -name '*.pom' \) | LC_ALL=C sort | sha256sum | cut -c1-16
else
  echo empty
fi
