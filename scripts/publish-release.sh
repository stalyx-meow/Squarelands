#!/usr/bin/env bash
set -euo pipefail
cd dist/release
shopt -s nullglob
updates=(Squarelands-Update-*.squarelands-update.gz)
[[ ${#updates[@]} == 1 && -s ${updates[0]} ]]
for archive in Squarelands-{Client,Server}-{win-x64.zip,mac-arm64.zip,mac-x64.zip,linux-x64.tar.gz}; do
  if [[ $archive == *.zip ]]; then unzip -tq "$archive"; else tar -tzf "$archive" >/dev/null; fi
done
archives=(Squarelands-*)
[[ ${#archives[@]} == 9 ]]

if [[ $GITHUB_REF == refs/heads/main ]]; then
  tag=continuous
  mv "${updates[0]}" Squarelands-Update.squarelands-update.gz
elif [[ $GITHUB_REF == refs/tags/v* ]]; then
  tag=$GITHUB_REF_NAME
else
  exit 1
fi
sha256sum Squarelands-* > SHA256SUMS.txt
assets=(Squarelands-* SHA256SUMS.txt)

if [[ $tag != continuous ]]; then
  # A version tag is a permanent snapshot. Never replace files on earlier releases.
  gh release create "$tag" --verify-tag --generate-notes "${assets[@]}"
  exit 0
fi

repo="repos/$GH_REPO"
current_main() {
  local head
  head=$(gh api "$repo/commits/main" --jq .sha)
  if [[ $head != "$GITHUB_SHA" ]]; then
    echo 'A newer commit is on main. Skipping this build.'
    exit 0
  fi
}
current_main
title="方域 · 网页版最新构建 (${GITHUB_SHA:0:8})"
cat > notes.md <<EOF
**自己玩或开服请下载 Server**，包含游戏网页、图形控制台和运行时。解压运行 Squarelands Server，点击「打开游戏 / 管理页面」。其他玩家在浏览器打开服主分享的网址即可。Client 是可选的桌面窗口。

- Windows 选 win-x64，Linux 桌面选 linux-x64，Apple 芯片选 mac-arm64，Intel Mac 选 mac-x64。
- 升级前请停服并备份。已安装轻量更新的服主如要使用完整包内置代码，请在停服时回退代码至按钮变灰。应用未签名、未公证。
- [按系统下载 / Download by platform](https://github.com/$GH_REPO/blob/main/readme.md) · [English](https://github.com/$GH_REPO/blob/main/README.en.md) · [源码 / Source](https://github.com/$GH_REPO/commit/$GITHUB_SHA) · [构建 / Build](https://github.com/$GH_REPO/actions/runs/$GITHUB_RUN_ID)
EOF
flags=(--target "$GITHUB_SHA" --title "$title" --notes-file notes.md --prerelease --latest=false)
if ! gh release view "$tag" >/dev/null 2>&1; then
  gh release create "$tag" "${flags[@]}" "${assets[@]}"
  exit 0
fi

# Transfer the full set first so an interrupted upload leaves all current URLs working.
release=$(gh api "$repo/releases/tags/$tag")
jq -e '.prerelease and (.draft | not)' <<<"$release" >/dev/null
mkdir incoming
for file in "${assets[@]}"; do mv "$file" "incoming/next-$file"; done
gh release upload "$tag" incoming/* --clobber
manifest=$(gh api "$repo/releases/tags/$tag")
asset_id() {
  jq -er --arg name "$1" '.assets[] | select(.name == $name and .state == "uploaded") | .id' <<<"$manifest"
}
for file in "${assets[@]}"; do
  digest=$(sha256sum "incoming/next-$file" | cut -d ' ' -f1)
  jq -e --arg name "next-$file" --arg hash "sha256:$digest" '.assets[] | select(.name == $name and .digest == $hash)' <<<"$manifest" >/dev/null
done
current_main
rename_asset() {
  gh api -X PATCH "$repo/releases/assets/$1" -f name="$2" --silent
}
for file in "${assets[@]}"; do
  old=$(asset_id "$file" || true)
  new=$(asset_id "next-$file")
  if [[ -n $old ]]; then rename_asset "$old" "previous-$old-$file"; fi
  if ! rename_asset "$new" "$file"; then
    if [[ -n $old ]]; then rename_asset "$old" "$file"; fi
    exit 1
  fi
  if [[ -n $old ]]; then gh api -X DELETE "$repo/releases/assets/$old" --silent; fi
done
gh api -X PATCH "$repo/git/refs/tags/continuous" -f sha="$GITHUB_SHA" -F force=true --silent
gh release edit "$tag" "${flags[@]}"
