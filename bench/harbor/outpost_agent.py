"""Outpost as a Harbor agent: runs one benchmark task with headless --bench inside the task's container.

    harbor run -d terminal-bench/terminal-bench-2-1 -a outpost_agent:OutpostSolo \\
        -m anthropic/claude-sonnet-5-5 -l 3

install() puts a Node of its own and the headless bundle under /opt/outpost, off PATH, so the
task's own toolchain is untouched. run() pipes the instruction into

    node headless.mjs --bench --json --link "$PWD" --trajectory /logs/agent/trajectory.json -

and the JSON it prints (status, report, cost) lands in /logs/agent/outpost.json. Afterwards
populate_context_post_run() reads the cost from there and the tokens from the ATIF trajectory.

Two variants: solo (the Artificer alone, --agent artificer) and full (the whole crew, the plan
approved by itself). OutpostSolo and OutpostFull fix one each; OutpostAgent takes --ak variant=…

The bundle is built by scripts/headless-build.ts into dist/outpost-headless.tar.gz, holding headless.mjs and skills/ (at its top or in one folder). Give
another with --ak bundle=<path or https URL>, or OUTPOST_BUNDLE.
"""

from __future__ import annotations

import json
import shlex
from pathlib import Path, PurePosixPath
from typing import Any, ClassVar, Literal, override

from pydantic import Field

from harbor.agents.capabilities import AgentCapabilities
from harbor.agents.installed.base import BaseInstalledAgent, with_prompt_template
from harbor.agents.options import InstalledAgentOptions
from harbor.environments.base import BaseEnvironment
from harbor.models.agent.context import AgentContext

# What B2's build makes, and where. Change these if the bundle's name moves.
BUNDLE_NAME = "outpost-headless.tar.gz"
REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_BUNDLE = REPO_ROOT / "dist" / BUNDLE_NAME
BUNDLE_ENTRY = "headless.mjs"

# Inside the container.
HOME = PurePosixPath("/opt/outpost")
NODE = HOME / "node" / "bin" / "node"
APP = HOME / "app"  # the bundle's folder: headless.mjs and skills/
DEFAULT_NODE_VERSION = "22.12.0"

# Where Harbor collects the agent's logs (EnvironmentPaths.agent_dir).
LOGS = PurePosixPath("/logs/agent")
RESULT_FILE = "outpost.json"
STDERR_FILE = "outpost.txt"
EXIT_FILE = "outpost.exit"
TRAJECTORY_FILE = "trajectory.json"

# Keys the run needs from the host, passed through when set.
PASSED_ENV = ("ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL")

Variant = Literal["solo", "full"]


class OutpostOptions(InstalledAgentOptions):
    variant: Variant | None = Field(
        default=None, description="solo: the Artificer alone. full: the whole crew."
    )
    bundle: str | None = Field(
        default=None,
        description=f"The headless bundle: a path on this machine or an https URL. Default $OUTPOST_BUNDLE, else dist/{BUNDLE_NAME}.",
    )
    node_version: str = Field(
        default=DEFAULT_NODE_VERSION, description="The Node put under /opt/outpost/node."
    )
    cmd_timeout: int = Field(
        default=900, gt=0, description="Seconds one shell command may run (--cmd-timeout)."
    )
    budget: float | None = Field(
        default=None, gt=0, description="Stop the run once it has spent this many dollars (--budget)."
    )


def model_id(model_name: str | None) -> str | None:
    """Harbor's provider/model (anthropic/claude-sonnet-5-5) as the model id Outpost takes."""
    if not model_name:
        return None
    provider, _, model = model_name.partition("/")
    if model and provider not in ("anthropic", "claude"):
        raise ValueError(f"Outpost runs Claude models through the Anthropic API, not {provider}.")
    return model or provider


def bundle_source(bundle: str | None) -> tuple[Literal["url", "path"], str]:
    """Where install() gets the bundle: an https URL to fetch in the container, or a file to upload."""
    if bundle and bundle.startswith(("https://", "http://")):
        return "url", bundle
    path = Path(bundle).expanduser() if bundle else DEFAULT_BUNDLE
    return "path", str(path)


def install_node_command(version: str) -> str:
    """Node's official Linux build (glibc; not Alpine's musl) into /opt/outpost/node."""
    v = shlex.quote(version)
    return (
        "set -eu; "
        'case "$(uname -m)" in x86_64|amd64) arch=x64;; aarch64|arm64) arch=arm64;; '
        '*) echo "outpost: no Node build for $(uname -m)" >&2; exit 1;; esac; '
        f"rm -rf {HOME}/node && mkdir -p {HOME}/node && "
        f'curl -fsSL "https://nodejs.org/dist/v{v}/node-v{v}-linux-$arch.tar.gz" '
        f"| tar -xz -C {HOME}/node --strip-components=1 && "
        f"{NODE} --version"
    )


def unpack_bundle_command(tarball: str) -> str:
    """Unpack the bundle into /opt/outpost/app, whether its files sit at its top or in one folder."""
    t = shlex.quote(tarball)
    return (
        "set -eu; "
        f"rm -rf {APP} {HOME}/unpack && mkdir -p {HOME}/unpack && tar -xzf {t} -C {HOME}/unpack && "
        f'entry="$(find {HOME}/unpack -maxdepth 2 -name {BUNDLE_ENTRY} -print | head -n 1)"; '
        f'[ -n "$entry" ] || {{ echo "outpost: no {BUNDLE_ENTRY} in the bundle" >&2; exit 1; }}; '
        f'mv "$(dirname "$entry")" {APP} && rm -rf {HOME}/unpack {t} && '
        f"chmod -R a+rX {HOME}"
    )


class OutpostAgent(BaseInstalledAgent):
    """Outpost's headless --bench run, installed under /opt/outpost in the task's container."""

    VARIANT: ClassVar[Variant] = "solo"
    capabilities = AgentCapabilities(atif=True)
    options_model = OutpostOptions

    @staticmethod
    @override
    def name() -> str:
        return "outpost"

    @property
    def options_(self) -> OutpostOptions:
        assert isinstance(self.options, OutpostOptions)
        return self.options

    @property
    def variant(self) -> Variant:
        return self.options_.variant or self.VARIANT

    @override
    async def install(self, environment: BaseEnvironment) -> None:
        kind, where = bundle_source(self.options_.bundle or self._get_env("OUTPOST_BUNDLE"))
        if kind == "path" and not Path(where).is_file():
            raise FileNotFoundError(
                f"No Outpost bundle at {where}. Build it with scripts/headless-build.ts, "
                "or give one with --ak bundle=<path or URL>."
            )
        await self.ensure_system_dependencies(environment, ("curl", "tar", "ca_certificates"))
        await self.exec_as_root(environment, install_node_command(self.options_.node_version))
        tarball = f"/tmp/{BUNDLE_NAME}"
        if kind == "url":
            await self.exec_as_root(environment, f"curl -fsSL {shlex.quote(where)} -o {tarball}")
        else:
            await environment.upload_file(where, tarball)
        await self.exec_as_root(environment, unpack_bundle_command(tarball))

    def run_env(self) -> dict[str, str]:
        """What the run is given: the API key, and that it's in a throwaway container."""
        env = {
            # Daytona and Modal sandboxes have no /.dockerenv; Harbor's environments are all throwaway.
            "OUTPOST_BENCH_CONTAINER": "1",
            "OUTPOST_BENCH_SKILLS": str(APP / "skills"),
        }
        for key in PASSED_ENV:
            value = self._get_env(key)
            if value:
                env[key] = value
        return env

    def headless_args(self) -> list[str]:
        """The flags headless.mjs is run with (the instruction comes on stdin, after the "-")."""
        o = self.options_
        args = ["--bench", "--json", "--link", "$PWD", "--cmd-timeout", str(o.cmd_timeout),
                "--trajectory", str(LOGS / TRAJECTORY_FILE)]
        if self.variant == "solo":
            args += ["--agent", "artificer"]
        model = model_id(self.model_name)
        if model:
            args += ["--model", model]
        if o.budget:
            args += ["--budget", f"{o.budget:g}"]
        return [*args, "-"]

    def run_command(self) -> str:
        """The shell line run() sends. The instruction is read from $OUTPOST_TASK, never quoted into it.

        Headless exits 1 when it failed and 2 when it stopped short (budget, turn limit); both still
        leave a result for the verifier to judge, so only a run that wrote no JSON counts as broken.
        """
        flags = " ".join('"$PWD"' if a == "$PWD" else shlex.quote(a) for a in self.headless_args())
        return (
            f"mkdir -p {LOGS}; "
            f'printf "%s" "$OUTPOST_TASK" | {NODE} {APP / BUNDLE_ENTRY} {flags} '
            f"> {LOGS / RESULT_FILE} 2> {LOGS / STDERR_FILE}; "
            f"code=$?; echo $code > {LOGS / EXIT_FILE}; "
            f'[ -s {LOGS / RESULT_FILE} ] || {{ tail -n 40 {LOGS / STDERR_FILE} >&2; exit "$code"; }}'
        )

    @override
    @with_prompt_template
    async def run(self, instruction: str, environment: BaseEnvironment, context: AgentContext) -> None:
        await self.exec_as_agent(
            environment, self.run_command(), env={**self.run_env(), "OUTPOST_TASK": instruction}
        )

    @override
    def populate_context_post_run(self, context: AgentContext) -> None:
        fill_context(context, self.logs_dir)


def _read_json(path: Path) -> dict[str, Any] | None:
    try:
        data = json.loads(path.read_text())
    except (OSError, ValueError):
        return None
    return data if isinstance(data, dict) else None


def fill_context(context: AgentContext, logs_dir: Path) -> None:
    """Cost from headless's JSON, tokens from the ATIF trajectory's totals (the crew's included)."""
    result = _read_json(logs_dir / RESULT_FILE) or {}
    metrics = (_read_json(logs_dir / TRAJECTORY_FILE) or {}).get("final_metrics") or {}
    if isinstance(result.get("costUsd"), (int, float)):
        context.cost_usd = float(result["costUsd"])
    elif isinstance(metrics.get("total_cost_usd"), (int, float)):
        context.cost_usd = float(metrics["total_cost_usd"])
    if metrics:
        context.n_input_tokens = int(metrics.get("total_prompt_tokens") or 0)
        context.n_cache_tokens = int(metrics.get("total_cached_tokens") or 0)
        context.n_output_tokens = int(metrics.get("total_completion_tokens") or 0)
    exit_code = None
    try:
        exit_code = int((logs_dir / EXIT_FILE).read_text().strip())
    except (OSError, ValueError):
        pass
    meta = {
        "status": result.get("status"),
        "exit_code": exit_code,
        "changed": len(result.get("changed") or []),
        "declined": len(result.get("declined") or []),
    }
    context.metadata = {**(context.metadata or {}), "outpost": {k: v for k, v in meta.items() if v is not None}}


class OutpostSolo(OutpostAgent):
    """The Artificer alone."""

    VARIANT: ClassVar[Variant] = "solo"

    @staticmethod
    @override
    def name() -> str:
        return "outpost-solo"


class OutpostFull(OutpostAgent):
    """The whole crew: the Quartermaster plans, approves its own plan and sends the crew."""

    VARIANT: ClassVar[Variant] = "full"

    @staticmethod
    @override
    def name() -> str:
        return "outpost-full"
