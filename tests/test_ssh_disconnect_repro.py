"""Opt-in real SSH transport interruption against a disposable local sshd."""

import json
import os
import select
import shlex
import shutil
import socket
import subprocess
import threading
import time
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
pytestmark = pytest.mark.skipif(
    os.name != "posix"
    or os.environ.get("YFC_SSH_REPRO") != "1"
    or not all(shutil.which(x) for x in ("ssh", "sshd", "ssh-keygen"))
    or os.geteuid() != 0,
    reason="opt-in disposable root container with OpenSSH required",
)


def _port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


class DropProxy:
    def __init__(self, server_port):
        self.listener = socket.socket()
        self.listener.bind(("127.0.0.1", 0))
        self.listener.listen(1)
        self.port = self.listener.getsockname()[1]
        self.server_port = server_port
        self.stop = threading.Event()
        self.thread = threading.Thread(target=self._serve, daemon=True)
        self.thread.start()

    def _serve(self):
        self.listener.settimeout(10)
        try:
            client, _ = self.listener.accept()
            with client, socket.create_connection(("127.0.0.1", self.server_port)) as server:
                while not self.stop.is_set():
                    readable, _, _ = select.select([client, server], [], [], 0.1)
                    for source in readable:
                        data = source.recv(65536)
                        if not data:
                            return
                        (server if source is client else client).sendall(data)
        except OSError:
            return

    def close(self):
        self.stop.set()
        self.thread.join(5)
        self.listener.close()


@pytest.mark.parametrize("disconnect_before_receipt", [True, False])
def test_real_ssh_disconnect_and_final_receipt(tmp_path, disconnect_before_receipt):
    key = tmp_path / "key"
    host_key = tmp_path / "host_key"
    for path in (key, host_key):
        subprocess.run(["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-f", str(path)], check=True)
    (tmp_path / "authorized_keys").write_text(key.with_suffix(".pub").read_text())
    port = _port()
    Path("/run/sshd").mkdir(parents=True, exist_ok=True)
    config = tmp_path / "sshd_config"
    config.write_text(
        f"Port {port}\nListenAddress 127.0.0.1\nHostKey {host_key}\n"
        f"PidFile {tmp_path / 'sshd.pid'}\nAuthorizedKeysFile {tmp_path / 'authorized_keys'}\n"
        "StrictModes no\nPermitRootLogin yes\nPubkeyAuthentication yes\n"
        "PasswordAuthentication no\nUsePAM yes\n"
    )
    server = subprocess.Popen(
        [shutil.which("sshd"), "-D", "-e", "-f", str(config)],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
    )
    proxy = DropProxy(port)
    client = None
    try:
        time.sleep(0.5)
        assert server.poll() is None, server.stderr.read().decode()
        root = tmp_path / "app"
        evidence = root / ".artifacts" / "operations" / "deployments" / "test"
        evidence.mkdir(parents=True)
        sha = "a" * 40
        backend, bot = "sha256:" + "b" * 64, "sha256:" + "c" * 64
        (evidence / "summary.json").write_text(
            json.dumps(
                {
                    "deployment_id": "test",
                    "target_revision": sha,
                    "previous_revision": "d" * 40,
                    "github_run_id": "100",
                    "github_run_attempt": "1",
                    "ci_run_id": "200",
                    "ci_run_attempt": "1",
                    "verdict": "active",
                    "ended_at": 1,
                    "stages": [{"status": "passed"}],
                }
            )
        )
        receipt = evidence / "receipt.json"
        finalize = shlex.join(
            [
                "python3",
                str(ROOT / "scripts" / "production_provenance.py"),
                "finalize-receipt",
                "--app-root",
                str(root),
                "--expected-revision",
                sha,
                "--run-id",
                "100",
                "--run-attempt",
                "1",
                "--ci-run-id",
                "200",
                "--ci-run-attempt",
                "1",
                "--backend-digest",
                backend,
                "--bot-digest",
                bot,
            ]
        )
        if disconnect_before_receipt:
            operation = (
                f"nohup sh -c {shlex.quote('sleep 2; ' + finalize)} >/dev/null 2>&1 </dev/null &"
            )
        else:
            operation = finalize + " >/dev/null;"
        known_hosts = tmp_path / "known_hosts"
        known_hosts.write_text(
            f"[127.0.0.1]:{proxy.port} " + host_key.with_suffix(".pub").read_text()
        )
        command = operation + " echo READY; sleep 20"
        client = subprocess.Popen(
            [
                "ssh",
                "-p",
                str(proxy.port),
                "-i",
                str(key),
                "-o",
                "BatchMode=yes",
                "-o",
                "IdentitiesOnly=yes",
                "-o",
                "StrictHostKeyChecking=yes",
                "-o",
                f"UserKnownHostsFile={known_hosts}",
                "root@127.0.0.1",
                command,
            ],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        assert select.select([client.stdout], [], [], 15)[0], "SSH did not start remote operation"
        assert client.stdout.readline().strip() == "READY"
        assert receipt.exists() is not disconnect_before_receipt
        proxy.close()
        assert client.wait(timeout=10) == 255
        deadline = time.monotonic() + 10
        while not receipt.exists() and time.monotonic() < deadline:
            time.sleep(0.1)
        assert receipt.exists()
        result = json.loads(receipt.read_text())
        assert result["status"] == "complete" and result["github_run_attempt"] == "1"
        assert result["backend_digest"] == backend and result["bot_digest"] == bot
    finally:
        proxy.close()
        if client is not None:
            if client.poll() is None:
                client.kill()
            client.communicate(timeout=5)
        server.terminate()
        server.communicate(timeout=5)
