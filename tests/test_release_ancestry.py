"""Exercise the documented release graph locally without remote writes or CI triggers."""

import os
import subprocess
from pathlib import Path


def test_two_releases_with_parallel_work_and_retry(tmp_path: Path) -> None:
    env = {key: value for key, value in os.environ.items() if not key.startswith("GIT_")}
    env.update(GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull)

    def git(*args: str, expected: int = 0) -> str:
        result = subprocess.run(
            ["git", "-c", "user.name=Fixture", "-c", "user.email=test@example.invalid", *args],
            cwd=tmp_path,
            env=env,
            text=True,
            capture_output=True,
            check=False,
        )
        assert result.returncode == expected, result.stdout + result.stderr
        return result.stdout.strip()

    def commit(file: str, content: str) -> None:
        (tmp_path / file).write_text(content, encoding="utf-8")
        git("add", file)
        git("commit", "-m", content)

    def merge(branch: str) -> None:
        git("merge", "--no-ff", "--no-edit", branch)

    git("init", "-b", "master")
    commit("shared", "initial")
    git("switch", "-c", "dev")
    git("switch", "-c", "first")
    commit("one", "first change")
    git("switch", "dev")
    merge("first")
    accepted = git("rev-parse", "dev")
    git("switch", "master")
    merge("dev")
    git("diff", "--exit-code", accepted, "master")
    assert git("rev-parse", "master^2") == accepted
    git("merge-base", "--is-ancestor", "master", "dev", expected=1)

    git("switch", "-c", "second", "dev")
    commit("two", "second change")
    git("switch", "-c", "parallel", "dev")
    commit("shared", "parallel change")
    git("switch", "dev")
    merge("parallel")
    assert git("rev-parse", "dev") != accepted
    git("diff", "--exit-code", accepted, "dev", expected=1)
    git("switch", "second")
    merge("dev")
    tree = git("rev-parse", "HEAD^{tree}")
    git("merge", "--no-ff", "--no-commit", "master")
    assert git("write-tree") == tree
    git("commit", "-m", "Include previous release")
    head = git("rev-parse", "HEAD")
    git("merge-base", "--is-ancestor", "master", "HEAD")
    merge("master")
    assert git("rev-parse", "HEAD") == head
    git("switch", "dev")
    merge("second")
    git("merge-base", "--is-ancestor", "master", "dev")
    assert git("rev-parse", "dev^{tree}") == tree
    git("switch", "master")
    merge("dev")
    assert git("rev-parse", "master^{tree}") == tree
    for branch in ("first", "parallel", "second", "dev"):
        git("merge-base", "--is-ancestor", branch, "master")

    git("switch", "-c", "conflict", accepted)
    commit("shared", "independent change")
    original = git("rev-parse", "HEAD")
    git("merge", "--no-ff", "--no-commit", "dev", expected=1)
    assert git("ls-files", "-u", "shared")
    git("merge", "--abort")
    assert git("rev-parse", "HEAD") == original
    assert git("status", "--porcelain") == ""
    assert git("show", "dev:shared") == "parallel change"
    assert git("show", "HEAD:shared") == "independent change"
