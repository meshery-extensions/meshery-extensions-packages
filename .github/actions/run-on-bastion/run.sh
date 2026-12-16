#!/usr/bin/env bash
# Runs BASTION_SCRIPT on the bastion, with the variables named in BASTION_ENVS
# exported to it. Both travel over stdin: see action.yml for why. BASTION_PORT is
# for tests.
set -euo pipefail

work_dir="$(mktemp -d)"
trap 'rm -rf "$work_dir"' EXIT
(umask 077 && printf '%s\n' "${BASTION_KEY//$'\r'/}" > "$work_dir/key")

read -r -d '' -a names <<< "${BASTION_ENVS//,/ }" || true
for name in ${names[@]+"${names[@]}"}; do
  if [[ ! "$name" =~ ^[A-Za-z_][A-Za-z0-9_]*$ || -z "${!name+set}" ]]; then
    echo "::error::envs names '$name', which is not a variable in the calling step's env" >&2
    exit 1
  fi
done

# One { } group, so bash runs nothing unless the whole script arrived.
payload() {
  local name
  echo '{'
  for name in ${names[@]+"${names[@]}"}; do
    printf 'export %s=%q\n' "$name" "${!name}"
  done
  printf '%s\n}\n' "$BASTION_SCRIPT"
}

# The remote bash reads all of stdin before it runs any of it, so no program in
# the script can consume the rest of the script as its own input.
#
# The host key is not verified, as before: the repository holds no known host
# key for the bastion, and accept-new with an empty file accepts any.
# shellcheck disable=SC2016 # $(cat) is for the remote shell
payload | ssh -T \
  -i "$work_dir/key" \
  -p "${BASTION_PORT:-22}" \
  -l "$BASTION_USERNAME" \
  -o BatchMode=yes \
  -o IdentitiesOnly=yes \
  -o ConnectTimeout=30 \
  -o ServerAliveInterval=30 \
  -o StrictHostKeyChecking=accept-new \
  -o UserKnownHostsFile="$work_dir/known_hosts" \
  -o LogLevel=ERROR \
  -- "${BASTION_HOST//[[:space:]]/}" 'bash -c '\''eval "$(cat)"'\'
