#!/bin/bash
# Run Pi 1.9.1 inside a throwaway Docker container (never on the host where the keys live).
# Node and an installed Pi are mounted read-only, so no image download is needed.
# Usage: run-pi-docker.sh <workdir> <tracedir> <pi args...>
# Env: NODE_PREFIX (dir with bin/node), PI_MODULES (node_modules with @earendil-works/pi-coding-agent@1.9.1),
#      KEYS_FILE (env file with GEMINI_API_KEY, NVIDIA_API_KEY, OPENROUTER_API_KEY), IMAGE (default debian:trixie-slim)
set -euo pipefail
WORK=$(realpath "$1"); TRACE=$(realpath "$2"); shift 2
REPO=$(realpath "$(dirname "$0")/../..")
: "${NODE_PREFIX:?}"; : "${PI_MODULES:?}"; : "${KEYS_FILE:?}"
exec docker run --rm --network host \
  --env-file "$KEYS_FILE" -e HOME=/tmp/home -e COPPERLINE_TRACE_DIR=/trace -e COPPERLINE_HOME=/opt/copperline-route \
  -e "COPPERLINE_RUN_ID=${COPPERLINE_RUN_ID:-local}" -e "COPPERLINE_ENGINE=${COPPERLINE_ENGINE:-}" -e "SWITCH_TO=${SWITCH_TO:-}" -e "COPPERLINE_POLICY=${COPPERLINE_POLICY:-/opt/copperline-route/policy/policy.json}" \
  ${EXTRA_DOCKER_ARGS:-} -v "$NODE_PREFIX:$NODE_PREFIX:ro" -v "$PI_MODULES:$PI_MODULES:ro" -v "$REPO:/opt/copperline-route:ro" \
  -v "$WORK:/work" -v "$TRACE:/trace" -w /work "${IMAGE:-debian:trixie-slim}" \
  "$NODE_PREFIX/bin/node" "$PI_MODULES/@earendil-works/pi-coding-agent/dist/cli.js" "$@"
