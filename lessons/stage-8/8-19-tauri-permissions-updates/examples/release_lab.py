"""Build and inspect a macOS disk image and verify a loopback-only update."""
import argparse
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import platform
import shutil
import subprocess
from tempfile import TemporaryDirectory, mkdtemp
from threading import Thread

APP = "Travel Policy Lab"
BIN = "travel-policy-desktop"
CURRENT = "1.0.0"
NEXT = "1.1.0"
CLI = [os.environ["TAURI_CLI"]] if "TAURI_CLI" in os.environ else [
    "npm", "exec", "--yes", "--package=@tauri-apps/cli@2.13.1", "--", "tauri"
]


def run(*args, **kwargs):
    return subprocess.run(args, check=True, **kwargs)


def build(project, target, version, public_key, env):
    # region overlay
    overlay = {
        "version": version,
        "plugins": {
            "updater": {
                "pubkey": public_key,
                "requireSignedVersion": True,
                "dangerousInsecureTransportProtocol": True,
            }
        },
    }
    # endregion overlay
    run(
        *CLI, "build", "--debug", "--bundles", "app", "--no-sign", "--ci",
        "--config", json.dumps(overlay), "--", "--locked", cwd=project, env=env,
    )
    return target / "debug" / "bundle" / "macos" / f"{APP}.app"


@contextmanager
def release_feed(artifact, signature, version, damaged=False):
    class Feed(BaseHTTPRequestHandler):
        def do_GET(self):
            address, port = self.server.server_address
            if self.path == "/latest.json":
                # region manifest
                content = json.dumps({
                    "version": version,
                    "url": f"http://{address}:{port}/release.app.tar.gz",
                    "signature": signature,
                }).encode()
                # endregion manifest
                mime = "application/json"
            elif self.path == "/release.app.tar.gz":
                content = b"invalid course fixture" if damaged else artifact
                mime = "application/octet-stream"
            else:
                self.send_error(404)
                return
            self.send_response(200)
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(len(content)))
            self.end_headers()
            self.wfile.write(content)

    with ThreadingHTTPServer(("127.0.0.1", 0), Feed) as server:
        worker = Thread(target=server.serve_forever)
        worker.start()
        try:
            yield "{}:{}".format(*server.server_address)
        finally:
            server.shutdown()
            worker.join()


def probe(binary, archive, signature):
    cases = [
        ("较新稳定版", NEXT, False, 0, "已通过签名验证"),
        ("包内容与签名不匹配", NEXT, True, 1, "The signature verification failed"),
        ("已经运行相同版本", CURRENT, False, 0, "没有更高的稳定版本"),
    ]
    for label, version, damaged, code, marker in cases:
        with release_feed(archive, signature, version, damaged) as address:
            result = subprocess.run(
                [binary, "--verify-local-update", address], capture_output=True, text=True,
                timeout=30, check=False,
            )
        log = (result.stdout + result.stderr).strip()
        print(f"{label} → {log}", flush=True)
        if result.returncode != code or marker not in log:
            raise SystemExit(f"更新实验结果与预期不符：{label}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("project", type=Path, help="包含 src-tauri 的工作区根目录")
    parser.add_argument("--interactive", action="store_true", help="验证后打开本地实验窗口")
    args = parser.parse_args()
    if platform.system() != "Darwin":
        parser.error("DMG 实验需要 macOS，Rust 判题可独立在 Linux 上运行")
    project = args.project.resolve()
    if not (project / "src-tauri" / "tauri.conf.json").is_file():
        parser.error("请选择包含 src-tauri/tauri.conf.json 的目录")

    # Bundling is local. The lab signer never reads credentials from the parent process.
    env = {name: value for name, value in os.environ.items() if not name.startswith(
        ("TAURI_SIGNING_", "APPLE_", "CSC_")
    )}
    with TemporaryDirectory(prefix="travel-update-") as temporary:
        scratch = Path(temporary)
        target = Path(env.setdefault("CARGO_TARGET_DIR", str(scratch / "target"))).resolve()
        env["CARGO_TARGET_DIR"] = str(target)
        private = scratch / "course.key"
        run(
            *CLI, "signer", "generate", "--ci", "--password", "", "--write-keys", private,
            env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        public = private.with_suffix(".key.pub").read_text().strip()

        candidate = build(project, target, NEXT, public, env)
        archive = scratch / "release.app.tar.gz"
        run("tar", "-czf", archive, "-C", candidate.parent, candidate.name)
        run(
            *CLI, "signer", "sign", "--private-key-path", private, "--password", "",
            "--app-version", NEXT, archive, env=env,
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        signature = archive.with_suffix(".gz.sig").read_text().strip()

        current = build(project, target, CURRENT, public, env)
        binary = current / "Contents" / "MacOS" / BIN
        volume = scratch / "volume"
        volume.mkdir()
        shutil.copytree(current, volume / current.name, symlinks=True)
        (volume / "Applications").symlink_to("/Applications", target_is_directory=True)
        dmg = scratch / f"{APP}_{CURRENT}_{platform.machine()}.dmg"
        run(
            "hdiutil", "create", "-srcfolder", volume, "-volname", APP,
            "-format", "UDZO", dmg,
        )
        run("hdiutil", "verify", dmg, stdout=subprocess.DEVNULL)
        artifact = archive.read_bytes()
        probe(binary, artifact, signature)
        output = Path(mkdtemp(prefix="travel-dmg-")) / dmg.name
        shutil.copy2(dmg, output)
        print(f"本地安装盘映像：{output}", flush=True)

        if args.interactive:
            with release_feed(artifact, signature, NEXT) as address:
                run(binary, "--update-lab", address)


if __name__ == "__main__":
    main()
