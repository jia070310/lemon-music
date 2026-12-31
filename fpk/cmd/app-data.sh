#!/bin/bash
# 卸载「保留 / 删除数据」：配置备份到卷根，避免随应用目录被清掉。
# 删除数据时只清理本应用配置目录，不删除用户自己的音乐库/下载目录。

app_volume_root() {
  local p="${TRIM_PKGVAR:-/vol1/@appdata/lemon-music}"
  case "${p}" in
    /vol[0-9]*) echo "${p}" | cut -d/ -f1-2 ;;
    *) echo "/vol1" ;;
  esac
}

app_keep_dir() {
  echo "$(app_volume_root)/.apps/lemon-music"
}

ad_log() {
  if declare -F log_config >/dev/null 2>&1; then
    log_config "$*" 2>/dev/null || true
  elif declare -F log_line >/dev/null 2>&1; then
    log_line "$*" 2>/dev/null || true
  fi
}

# 清理配置目录里历史遗留的「递归嵌套副本」：<root>/config/config/...
# 旧版脚本在卸载备份时删旧备份失败、又把整目录 cp 进已有 config 里，导致每卸载重装一次多套一层
# （config/config/config/...），可膨胀到几十 GB。真实配置始终在 <root> 顶层，子目录 config 不会被应用使用。
# 仅在 <root>/config 下确实又套了一层 config 时才清理，避免误删未知目录。
cleanup_nested_config_in() {
  local root="${1:-}"
  [ -n "${root}" ] || return 0
  local child="${root}/config"
  [ -d "${child}/config" ] || return 0
  local before=""
  before="$(du -sh "${child}" 2>/dev/null | cut -f1)"
  if rm -rf "${child}" 2>/dev/null && [ ! -e "${child}" ]; then
    ad_log "cleanup_nested_config removed ${child}${before:+ (${before})}"
    return 0
  fi
  ad_log "cleanup_nested_config fail ${child}"
  return 1
}

# 把 src 的「内容」拷进已存在的 dst（不会因为 dst/config 已存在而再嵌套一层）；
# 排除可重建的 cache 与历史嵌套目录 config。
copy_dir_contents() {
  local src="${1:-}" dst="${2:-}"
  [ -d "${src}" ] && [ -d "${dst}" ] || return 1
  if command -v tar >/dev/null 2>&1; then
    (
      cd "${src}" || exit 1
      tar cf - --exclude=./cache --exclude=./config . 2>/dev/null
    ) | (
      cd "${dst}" || exit 1
      tar xf - 2>/dev/null
    )
    return $?
  fi
  cp -a "${src}/." "${dst}/" 2>/dev/null
}

is_app_managed_path() {
  local target="${1:-}"
  [ -n "${target}" ] || return 1
  case "${target}" in
    "${TRIM_PKGVAR}"|"${TRIM_PKGVAR}"/*|"${TRIM_PKGETC}"|"${TRIM_PKGETC}"/*|"${TRIM_APPDEST}"|"${TRIM_APPDEST}"/*)
      return 0
      ;;
  esac
  return 1
}

backup_app_data() {
  local dest src_config staging alt
  dest="$(app_keep_dir)"
  mkdir -p "${dest}" 2>/dev/null || true
  load_paths
  src_config="$(resolve_config_path)"
  [ -d "${src_config}" ] || return 0

  # 1) 先清源目录与旧备份里的历史嵌套副本，避免继续把脏数据备份下去
  cleanup_nested_config_in "${src_config}" || true
  cleanup_nested_config_in "${dest}" || true

  # 2) 先写临时目录，校验数据库在，再替换旧备份；任何一步失败都不会把新备份套进旧目录
  staging="${dest}/config.new.$$"
  rm -rf "${staging}" 2>/dev/null || true
  if ! mkdir -p "${staging}" 2>/dev/null; then
    ad_log "backup_app_data fail: cannot mkdir ${staging}"
    return 1
  fi
  copy_dir_contents "${src_config}" "${staging}" || true
  if [ -f "${src_config}/lx-music.db" ] && [ ! -f "${staging}/lx-music.db" ]; then
    ad_log "backup_app_data fail: missing lx-music.db in ${staging}"
    rm -rf "${staging}" 2>/dev/null || true
    return 1
  fi

  if rm -rf "${dest}/config" 2>/dev/null && [ ! -e "${dest}/config" ] && mv "${staging}" "${dest}/config" 2>/dev/null; then
    :
  else
    # 旧备份删不掉（历史文件属主/权限异常）：不覆盖，改存带时间戳的独立备份，恢复时取最新
    alt="${dest}/config.$(date +%Y%m%d%H%M%S)"
    if mv "${staging}" "${alt}" 2>/dev/null; then
      ad_log "backup_app_data fallback ${alt}"
    else
      ad_log "backup_app_data fail: cannot move ${staging}"
      rm -rf "${staging}" 2>/dev/null || true
      return 1
    fi
  fi

  if [ -f "${PATHS_CONF}" ]; then
    cp -a "${PATHS_CONF}" "${dest}/paths.conf" 2>/dev/null || true
  fi
  date -Iseconds > "${dest}/saved_at" 2>/dev/null || true
  echo "kept data in ${dest}"
}

restore_app_data() {
  local src dest_config backup_dir
  src="$(app_keep_dir)"
  [ -d "${src}" ] || return 1
  # 旧版备份可能在 keep/config 下递归嵌套了多份，先清掉再恢复（避免再把几十 GB 拷回应用目录）
  cleanup_nested_config_in "${src}" || true

  backup_dir="${src}/config"
  if [ ! -d "${backup_dir}" ]; then
    # 兼容 fallback 的时间戳备份目录（取最新一个）
    backup_dir="$(ls -1d "${src}"/config.[0-9]* 2>/dev/null | tail -1)"
  fi
  [ -n "${backup_dir}" ] && [ -d "${backup_dir}" ] || return 1

  dest_config="$(default_config_path)"
  mkdir -p "${dest_config}" 2>/dev/null || true
  # 目标目录里若有历史嵌套副本，先清掉再覆盖，避免恢复后又带回来
  cleanup_nested_config_in "${dest_config}" || true
  copy_dir_contents "${backup_dir}" "${dest_config}" || true

  if [ -f "${src}/paths.conf" ]; then
    mkdir -p "$(dirname "${PATHS_CONF}")" 2>/dev/null || true
    cp -a "${src}/paths.conf" "${PATHS_CONF}" 2>/dev/null || true
  fi
  echo "restored data from ${src}"
}

remove_app_images() {
  # 原生版不再使用 Docker 镜像；升级用户若残留旧镜像，尽量清理
  if ! command -v docker >/dev/null 2>&1; then
    return 0
  fi
  docker images --format '{{.Repository}}:{{.Tag}}' 2>/dev/null \
    | grep -E '(^|/)lemon-muisc:|(^|/)lemon-music:' \
    | while read -r img; do
        [ -z "${img}" ] && continue
        docker rmi -f "${img}" >/dev/null 2>&1 || true
      done
}

purge_app_data() {
  local music downloads config keep
  load_paths
  music="${wizard_music_path:-}"
  downloads="${wizard_downloads_path:-}"
  config="$(resolve_config_path)"

  if is_app_managed_path "${config}"; then
    rm -rf "${config}"
  fi
  if is_app_managed_path "${music}"; then
    rm -rf "${music}"
  fi
  if is_app_managed_path "${downloads}"; then
    rm -rf "${downloads}"
  fi

  rm -rf "${TRIM_PKGVAR}/config" "${TRIM_PKGVAR}/log" \
    "${TRIM_PKGVAR}/music" "${TRIM_PKGVAR}/downloads" \
    "${TRIM_PKGVAR}/runtime" "${TRIM_PKGVAR}/npm"
  rm -f "${TRIM_PKGVAR}/accessible_paths" "${TRIM_PKGVAR}/install.status" \
    "${TRIM_PKGVAR}/npm.deps.stamp"
  rm -rf "${TRIM_PKGETC}"

  keep="$(app_keep_dir)"
  rm -rf "${keep}"

  remove_app_images
  echo "purged app config (user music folders outside app dir were not deleted)"
}
