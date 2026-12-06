"""The command OutpostAgent builds, what install() sends, and what it reads back. No container, no model."""

import json
import shlex
import subprocess
import tarfile
from pathlib import Path
from types import SimpleNamespace

import pytest

from harbor.models.agent.context import AgentContext

import outpost_agent as oa
from outpost_agent import OutpostAgent, OutpostFull, OutpostSolo


def make(cls=OutpostAgent, tmp_path: Path | None = None, **kwargs):
    agent = cls(logs_dir=tmp_path or Path("/tmp/outpost-test-logs"), **kwargs)

    async def deps(environment, dependencies):  # Harbor's own package probing, not ours to test
        environment.calls.append(("deps", dependencies))

    agent.ensure_system_dependencies = deps
    return agent


class FakeEnv:
    """Records what the agent asks of the container."""

    default_user = None

    def __init__(self):
        self.calls: list[tuple] = []

    async def exec(self, command, user=None, env=None, cwd=None, timeout_sec=None):
        self.calls.append(("exec", command, user, env))
        return SimpleNamespace(return_code=0, stdout="", stderr="")

    async def upload_file(self, source, target):
        self.calls.append(("upload", str(source), target))


def test_solo_runs_the_artificer_with_the_bench_flags():
    a = make(OutpostSolo, model_name="anthropic/claude-sonnet-5-5")
    assert a.name() == "outpost-solo"
    assert a.headless_args() == [
        "--bench", "--json", "--link", "$PWD", "--cmd-timeout", "900",
        "--trajectory", "/logs/agent/trajectory.json",
        "--agent", "artificer", "--model", "claude-sonnet-5-5", "-",
    ]


def test_full_runs_the_whole_crew():
    a = make(OutpostFull, model_name="anthropic/claude-opus-5-5", budget=4, cmd_timeout=1800)
    assert a.name() == "outpost-full"
    args = a.headless_args()
    assert "--agent" not in args
    assert args[args.index("--cmd-timeout") + 1] == "1800"
    assert args[args.index("--budget") + 1] == "4"
    assert args[-1] == "-"


def test_the_variant_can_be_chosen_on_the_base_class():
    assert "--agent" in make().headless_args()
    assert "--agent" not in make(variant="full").headless_args()
    with pytest.raises(ValueError):
        make(variant="crowd")


def test_without_a_model_each_crew_member_keeps_its_default():
    assert "--model" not in make().headless_args()


def test_model_ids():
    assert oa.model_id("anthropic/claude-haiku-5-5") == "claude-haiku-5-5"
    assert oa.model_id("claude-haiku-5-5") == "claude-haiku-5-5"
    assert oa.model_id(None) is None
    with pytest.raises(ValueError, match="openai"):
        oa.model_id("openai/gpt-5")


def test_the_command_runs_the_bundled_node_off_path_and_keeps_the_task_out_of_the_line():
    cmd = make(model_name="anthropic/claude-sonnet-5-5").run_command()
    assert '| /opt/outpost/node/bin/node /opt/outpost/app/headless.mjs --bench --json --link "$PWD" ' in cmd
    assert 'printf "%s" "$OUTPOST_TASK" |' in cmd
    assert "> /logs/agent/outpost.json 2> /logs/agent/outpost.txt" in cmd
    # It parses as one shell line.
    assert shlex.split(cmd)


def test_the_command_in_a_real_shell(tmp_path: Path):
    """With a stand-in node, the line pipes the task in, writes the JSON, and only fails without one."""
    node = tmp_path / "node"
    node.write_text(
        "#!/bin/sh\n"
        'task="$(cat)"; shift\n'  # drop headless.mjs
        'printf "%s\\n" "$*" > "$LOGS/args"\n'
        'printf "%s" "$task" > "$LOGS/task"\n'
        '[ "$task" = "fail" ] && exit 1\n'
        'echo \'{"status":"incomplete","costUsd":0.5}\'; exit 2\n'
    )
    node.chmod(0o755)
    logs = tmp_path / "logs"
    work = tmp_path / "work"
    work.mkdir()
    cmd = make().run_command().replace("/opt/outpost/node/bin/node", str(node)).replace("/logs/agent", str(logs))
    task = "Fix the build. Don't touch $HOME or `rm` anything; it's \"quoted\"."

    def run(text):
        return subprocess.run(["bash", "-c", cmd], cwd=work, env={"OUTPOST_TASK": text, "LOGS": str(logs), "PATH": "/usr/bin:/bin"},
                              capture_output=True, text=True)

    r = run(task)
    assert r.returncode == 0, "stopped short (2) still leaves a result to verify"
    assert (logs / "task").read_text() == task
    assert f"--link {work.resolve()}" in (logs / "args").read_text() or f"--link {work}" in (logs / "args").read_text()
    assert json.loads((logs / "outpost.json").read_text())["costUsd"] == 0.5
    assert (logs / "outpost.exit").read_text().strip() == "2"

    r = run("fail")
    assert r.returncode == 1, "no JSON: the run is broken"


def test_run_env_says_it_is_a_container_and_passes_the_key(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-test")
    monkeypatch.delenv("ANTHROPIC_BASE_URL", raising=False)
    env = make().run_env()
    assert env == {"OUTPOST_BENCH_CONTAINER": "1", "OUTPOST_BENCH_SKILLS": "/opt/outpost/app/skills", "ANTHROPIC_API_KEY": "sk-test"}


async def test_run_sends_the_instruction_in_the_environment(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-test")
    env = FakeEnv()
    a = make()
    await a.run("Make it pass.", env, AgentContext())
    [(_, command, user, run_env)] = env.calls
    assert "Make it pass." not in command
    assert run_env["OUTPOST_TASK"] == "Make it pass."
    assert user is None, "runs as the task's own user"


async def test_install_uploads_a_local_bundle_and_puts_everything_under_opt_outpost(tmp_path: Path):
    bundle = tmp_path / "b.tar.gz"
    bundle.write_bytes(b"not really")
    env = FakeEnv()
    await make(bundle=str(bundle), node_version="22.9.0").install(env)
    assert env.calls[0] == ("deps", ("curl", "tar", "ca_certificates"))
    uploads = [c for c in env.calls if c[0] == "upload"]
    assert uploads == [("upload", str(bundle), "/tmp/outpost-headless.tar.gz")]
    commands = " ".join(c[1] for c in env.calls if c[0] == "exec")
    assert "https://nodejs.org/dist/v22.9.0/node-v22.9.0-linux-$arch.tar.gz" in commands
    assert "tar -xz -C /opt/outpost/node" in commands
    assert "mv \"$(dirname \"$entry\")\" /opt/outpost/app" in commands


async def test_install_fetches_a_bundle_url_in_the_container():
    env = FakeEnv()
    await make(bundle="https://example.invalid/outpost-headless.tar.gz").install(env)
    assert not [c for c in env.calls if c[0] == "upload"]
    assert any(c[0] == "exec" and "curl -fsSL https://example.invalid/outpost-headless.tar.gz -o /tmp/outpost-headless.tar.gz" in c[1] for c in env.calls)


async def test_install_says_how_to_build_a_missing_bundle_before_installing_anything(tmp_path: Path):
    env = FakeEnv()
    with pytest.raises(FileNotFoundError, match="headless-build"):
        await make(bundle=str(tmp_path / "missing.tar.gz")).install(env)
    assert env.calls == []


@pytest.mark.parametrize("nested", [False, True])
def test_unpack_finds_headless_at_the_top_or_in_one_folder(tmp_path: Path, nested: bool):
    src = tmp_path / "src"
    root = src / "outpost" if nested else src
    (root / "skills").mkdir(parents=True)
    (root / "headless.mjs").write_text("// bundle")
    (root / "skills" / "a.md").write_text("skill")
    tarball = tmp_path / "outpost-headless.tar.gz"
    with tarfile.open(tarball, "w:gz") as t:
        for p in src.iterdir():
            t.add(p, arcname=p.name)
    home = tmp_path / "opt"
    cmd = oa.unpack_bundle_command(str(tarball)).replace("/opt/outpost", str(home))
    r = subprocess.run(["bash", "-c", cmd], capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
    assert (home / "app" / "headless.mjs").read_text() == "// bundle"
    assert (home / "app" / "skills" / "a.md").exists()
    assert not tarball.exists()


def test_context_reads_cost_from_the_json_and_tokens_from_the_trajectory(tmp_path: Path):
    (tmp_path / "outpost.json").write_text(json.dumps({"status": "done", "costUsd": 1.2345, "changed": [{"path": "a"}], "declined": []}))
    (tmp_path / "trajectory.json").write_text(json.dumps({"final_metrics": {
        "total_prompt_tokens": 1000, "total_completion_tokens": 200, "total_cached_tokens": 800, "total_cost_usd": 1.2, "total_steps": 5}}))
    (tmp_path / "outpost.exit").write_text("0\n")
    ctx = AgentContext()
    make(tmp_path=tmp_path).populate_context_post_run(ctx)
    assert ctx.cost_usd == 1.2345
    assert (ctx.n_input_tokens, ctx.n_cache_tokens, ctx.n_output_tokens) == (1000, 800, 200)
    assert ctx.metadata == {"outpost": {"status": "done", "exit_code": 0, "changed": 1, "declined": 0}}


def test_context_with_nothing_written_stays_empty(tmp_path: Path):
    ctx = AgentContext()
    make(tmp_path=tmp_path).populate_context_post_run(ctx)
    assert ctx.cost_usd is None and ctx.n_input_tokens is None


def test_default_bundle_is_what_headless_build_writes():
    build = (oa.REPO_ROOT / "scripts" / "headless-build.ts").read_text()
    assert f'join(DIST, "{oa.BUNDLE_NAME}")' in build, "headless-build writes another name: change BUNDLE_NAME to match"
    assert oa.DEFAULT_BUNDLE == oa.REPO_ROOT / "dist" / oa.BUNDLE_NAME
