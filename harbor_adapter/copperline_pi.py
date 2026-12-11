"""Harbor adapter: Harbor's own Pi agent, plus the copperline-route plugin.

Harbor 0.28.0's Pi adapter (harbor/agents/installed/pi.py) has no option to load an extra Pi
extension. This subclass keeps everything Harbor does and adds three things:
  1. uploads plugin/src, policy/ and prices/ to /opt/copperline-route in the task container;
  2. adds `--extension /opt/copperline-route/plugin/src/index.ts` to the Pi command;
  3. sets COPPERLINE_TRACE_DIR inside Harbor's agent log folder, so the decision records,
     receipt and sub-task specs come back with the trial output.
It also pins Pi to 1.9.1 unless `--ak version=...` says otherwise.

Run (from the repository root):
  PYTHONPATH=. harbor run -t swe-rebench/<task> -a harbor_adapter.copperline_pi:CopperlinePi \
      -m copperline/auto --env-file <keys.env> \
      --ae 'GEMINI_API_KEY=${GEMINI_API_KEY}' --ae 'NVIDIA_API_KEY=${NVIDIA_API_KEY}' \
      --ae 'OPENROUTER_API_KEY=${OPENROUTER_API_KEY}'
"""

from __future__ import annotations

import os
import shlex
import shutil
import tempfile
from pathlib import Path
from typing import Any

from harbor.agents.installed.pi import Pi

PI_VERSION = "1.9.1"
REMOTE_HOME = "/opt/copperline-route"
REPO = Path(__file__).resolve().parent.parent
# Only the plugin and the files around it go into the container (never node_modules or runs).
UPLOAD = ["plugin/src", "plugin/package.json", "policy", "prices", "harness"]
# Optional settings passed through from the host environment when set.
PASS_THROUGH = ["COPPERLINE_ENGINE", "COPPERLINE_ROUTING", "COPPERLINE_RUN_ID"]
# Optional offline install. Harbor's own install downloads nvm, Node and Pi's npm packages in every
# task container, which takes over 30 minutes on a slow link. When both folders below exist, the
# adapter copies them from this machine instead: an official Node 22 build and a node_modules
# holding @earendil-works/pi-coding-agent@1.9.1 (made with `npm install @earendil-works/pi-coding-agent@1.9.1`).
LOCAL_NODE = os.environ.get("COPPERLINE_LOCAL_NODE", "")  # folder with bin/node
LOCAL_PI_MODULES = os.environ.get("COPPERLINE_LOCAL_PI_MODULES", "")  # node_modules folder
REMOTE_NODE = "/opt/copperline-node"
REMOTE_PI = "/opt/copperline-pi/node_modules"


def plugin_enabled() -> bool:
    """COPPERLINE_PLUGIN=0: configurations A and B, Pi pinned to one model with only harness/wait-on-limit.ts."""
    return os.environ.get("COPPERLINE_PLUGIN", "1") != "0"


class CopperlinePi(Pi):
    """Pi with the copperline-route plugin loaded."""

    def __init__(self, *args: Any, **kwargs: Any) -> None:
        kwargs.setdefault("version", PI_VERSION)
        super().__init__(*args, **kwargs)

    @staticmethod
    def name() -> str:
        return "copperline-pi"

    async def install(self, environment: Any) -> None:
        node, mods = Path(LOCAL_NODE), Path(LOCAL_PI_MODULES)
        if not (LOCAL_NODE and LOCAL_PI_MODULES and (node / "bin/node").is_file()
                and (mods / "@earendil-works/pi-coding-agent/package.json").is_file()):
            await super().install(environment)  # Harbor's normal online install
            return
        await self.exec_as_root(environment, command=f"mkdir -p {REMOTE_NODE} {REMOTE_PI}")
        await environment.upload_dir(node, REMOTE_NODE)
        await environment.upload_dir(mods, REMOTE_PI)
        cli = f"{REMOTE_PI}/@earendil-works/pi-coding-agent/dist/cli.js"
        wrapper = f'#!/bin/sh\nexec {REMOTE_NODE}/bin/node {cli} "$@"\n'
        await self.exec_as_root(environment, command=(
            f"printf %b {shlex.quote(wrapper)} > /usr/local/bin/pi && chmod 755 /usr/local/bin/pi"
            f" && chmod -R a+rX {REMOTE_NODE} /opt/copperline-pi"))
        # Harbor's run command starts with `. ~/.nvm/nvm.sh`; give it a file that puts Node on PATH.
        await self.exec_as_agent(environment, command=(
            f"mkdir -p ~/.nvm && echo 'export PATH={REMOTE_NODE}/bin:$PATH' > ~/.nvm/nvm.sh"
            f" && . ~/.nvm/nvm.sh && pi --version"))

    def _trace_dir(self) -> str:
        return f"{self.environment_logs_dir}/copperline"

    def build_cli_flags(self) -> str:
        flags = super().build_cli_flags()
        # Best: the router plugin. A and B: only the wait-on-limit helper (keeps the model pinned).
        entry = "/plugin/src/index.ts" if plugin_enabled() else "/harness/wait-on-limit.ts"
        ext = f"--extension {shlex.quote(REMOTE_HOME + entry)}"
        return f"{flags} {ext}".strip()

    async def _upload_plugin(self, environment: Any) -> None:
        with tempfile.TemporaryDirectory(prefix="copperline-upload-") as tmp:
            stage = Path(tmp) / "copperline-route"
            for rel in UPLOAD:
                src = REPO / rel
                dst = stage / rel
                dst.parent.mkdir(parents=True, exist_ok=True)
                if src.is_dir():
                    shutil.copytree(src, dst, ignore=shutil.ignore_patterns("node_modules", "*.test.ts"))
                else:
                    shutil.copy2(src, dst)
            await self.exec_as_root(environment, command=f"mkdir -p {REMOTE_HOME}")
            await environment.upload_dir(stage, REMOTE_HOME)
        await self.exec_as_root(environment, command=f"chmod -R a+rX {REMOTE_HOME}")
        await self.exec_as_agent(environment, command=f"mkdir -p {shlex.quote(self._trace_dir())}")

    async def run(self, instruction: str, environment: Any, context: Any) -> None:
        await self._upload_plugin(environment)
        await super().run(instruction, environment, context)

    async def exec_as_agent(self, environment: Any, command: str, env: dict[str, str] | None = None, cwd: str | None = None, timeout_sec: int | None = None) -> Any:
        # Add the plugin's settings to the Pi command only (Harbor's run() builds it with `pi --print`).
        if "pi --print" in command:
            env = dict(env or {})
            env.setdefault("COPPERLINE_HOME", REMOTE_HOME)
            env.setdefault("COPPERLINE_TRACE_DIR", self._trace_dir())
            for name in PASS_THROUGH:
                if os.environ.get(name):
                    env.setdefault(name, os.environ[name])
        return await super().exec_as_agent(environment, command, env=env, cwd=cwd, timeout_sec=timeout_sec)
