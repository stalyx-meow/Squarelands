#!/usr/bin/env bash
set -euo pipefail
cd dist/release
assets=(Squarelands-Web.zip SHA256SUMS.txt)
unzip -tq Squarelands-Web.zip
sha256sum Squarelands-Web.zip | cmp - SHA256SUMS.txt

if [[ $GITHUB_REF == refs/heads/main ]]; then
  tag=continuous
elif [[ $GITHUB_REF == refs/tags/v* ]]; then
  tag=$GITHUB_REF_NAME
else
  exit 1
fi
cat > notes.md <<EOF
**加入游戏只需浏览器。** 打开服主分享的网址即可注册或登录。

[下载网页版完整包](https://github.com/$GH_REPO/releases/download/$tag/Squarelands-Web.zip) · [校验文件](https://github.com/$GH_REPO/releases/download/$tag/SHA256SUMS.txt)

自己玩或开服请安装 [Node.js 24+](https://nodejs.org/)，将 ZIP 完整解压。Windows 双击 start.bat，macOS 双击 start.command，Linux 运行 \`sh start.sh\`。默认仅本机可访问。首次启动请保存终端中的 root 密码，升级前请停服并备份存档目录。

[开服与联机](https://github.com/$GH_REPO/blob/$GITHUB_SHA/readme.md) · [English](https://github.com/$GH_REPO/blob/$GITHUB_SHA/README.en.md) · [源码](https://github.com/$GH_REPO/commit/$GITHUB_SHA) · [构建](https://github.com/$GH_REPO/actions/runs/$GITHUB_RUN_ID)
EOF

if [[ $tag != continuous ]]; then
  gh release create "$tag" --verify-tag --notes-file notes.md --generate-notes "${assets[@]}"
  exit 0
fi
printf '\n旧版 Client、Server 和专用更新包仅供历史版本使用。后续构建统一提供 Squarelands-Web.zip 和校验文件。\n' >> notes.md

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
# Keep both originals until all public names have switched.
undo_ids=()
undo_names=()
obsolete=()
switch_name() {
  rename_asset "$1" "$3"
  undo_ids+=("$1")
  undo_names+=("$2")
}
rollback() {
  local i
  for ((i=${#undo_ids[@]}-1; i>=0; i--)); do
    rename_asset "${undo_ids[i]}" "${undo_names[i]}" || echo "Could not restore asset ${undo_ids[i]} to ${undo_names[i]}" >&2
  done
}
trap rollback EXIT
for file in "${assets[@]}"; do
  old=$(asset_id "$file" || true)
  new=$(asset_id "next-$file")
  if [[ -n $old ]]; then
    switch_name "$old" "$file" "previous-$old-$file"
    obsolete+=("$old")
  fi
  switch_name "$new" "next-$file" "$file"
done
trap - EXIT
for ((i=0; i<${#obsolete[@]}; i++)); do
  gh api -X DELETE "$repo/releases/assets/${obsolete[i]}" --silent
done
gh api -X PATCH "$repo/git/refs/tags/continuous" -f sha="$GITHUB_SHA" -F force=true --silent
gh release edit "$tag" "${flags[@]}"
