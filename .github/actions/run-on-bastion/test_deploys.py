"""Checks that no meshery-cloud deploy puts a secret on a command line.

Intent: every local account on the bastion can list other accounts' command
lines, so a deploy must pass no secret as an argument of any program there, and
must still hand git and helm the values it did before.

Each deploy step is read from its workflow and run through run.sh against an
sshd started here. git, helm and kubectl are stand-ins that record the command
line of every process on the machine while they run.

Run: python3 .github/actions/run-on-bastion/test_deploys.py
Needs: sshd, git, PyYAML.
"""
import getpass
import os
from pathlib import Path
import re
import shutil
import socket
import subprocess
import tempfile
import time
import unittest

import yaml

ACTION = Path(__file__).resolve().parent
WORKFLOWS = ACTION.parents[1] / "workflows"
SECRET = re.compile(r"\$\{\{\s*secrets\.")

# Values helm must receive, by workflow and job. The names are the chart's.
DRIVE = "env.gdriveOAuthClientSecret"
DEPLOYS = {
    ("meshery-cloud-release.yml", "staging"): {DRIVE: "GDRIVE_OAUTH_CLIENT_SECRET_STAGING"},
    ("meshery-cloud-release.yml", "prod"): {
        DRIVE: "GDRIVE_OAUTH_CLIENT_SECRET_PRODUCTION",
        "env.supportCaseTokenSecret": "SUPPORT_CASE_TOKEN_SECRET",
        "env.supportFeedbackGithubToken": "SUPPORT_FEEDBACK_GITHUB_TOKEN",
    },
    ("meshery-cloud-build-reusable.yml", "build-meshery-cloud"): {
        DRIVE: "GDRIVE_OAUTH_CLIENT_SECRET_STAGING"
    },
}

STAND_IN = r"""#!/usr/bin/env bash
ps axww -o args= >> "$RECORD/processes"
printf '%s\n' "$(basename "$0") $*" >> "$RECORD/calls"
case "$(basename "$0")" in
  git)
    config=()
    while [ "${1:-}" = -c ]; do config+=(-c "$2"); shift 2; done
    if [ "${1:-}" = fetch ]; then
      printf 'url=%s\n\n' "$2" | PATH="$REAL_PATH" GIT_TERMINAL_PROMPT=0 git "${config[@]}" credential fill > "$RECORD/git-credential"
    fi ;;
  helm)
    while [ $# -gt 0 ]; do
      if [ "$1" = --set-file ] && [[ "${2#*=}" = /dev/fd/* ]]; then
        cat "${2#*=}" > "$RECORD/value-${2%%=*}"
      fi
      shift
    done ;;
esac
"""


def deploy_step(workflow, job):
    steps = yaml.safe_load((WORKFLOWS / workflow).read_text())["jobs"][job]["steps"]
    (step,) = [s for s in steps if "helm upgrade" in str(s.get("with", {}).get("script", ""))]
    return step


class Deploys(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp(prefix="bastion"))
        self.addCleanup(shutil.rmtree, self.dir)
        self.home = self.dir / "home"
        self.record = self.dir / "record"
        stand_ins = self.dir / "bin"
        for folder in (self.home / "deploy/meshery-cloud", self.record, stand_ins):
            folder.mkdir(parents=True)
        for name in ("git", "helm", "kubectl"):
            (stand_ins / name).write_text(STAND_IN)
            (stand_ins / name).chmod(0o755)

        for key in ("host", "user"):
            subprocess.run(["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-f", self.dir / key], check=True)
        # Runs the command as sshd does, `bash -c "<command>"`, in a scratch home.
        login = self.dir / "login"
        login.write_text(
            "#!/usr/bin/env bash\n"
            f"export HOME='{self.home}' RECORD='{self.record}' REAL_PATH=\"$PATH\"\n"
            f"export PATH='{stand_ins}':\"$PATH\"\n"
            'cd "$HOME" && exec bash -c "$SSH_ORIGINAL_COMMAND"\n'
        )
        login.chmod(0o755)
        with socket.socket() as probe:
            probe.bind(("127.0.0.1", 0))
            self.port = probe.getsockname()[1]
        config = self.dir / "sshd_config"
        config.write_text(
            f"ListenAddress 127.0.0.1:{self.port}\nHostKey {self.dir}/host\nPidFile none\n"
            f"AuthorizedKeysFile {self.dir}/user.pub\nStrictModes no\nUsePAM no\n"
            f"PasswordAuthentication no\nForceCommand {login}\n"
        )
        sshd = shutil.which("sshd", path=os.environ["PATH"] + ":/usr/sbin")
        server = subprocess.Popen([sshd, "-D", "-e", "-f", config], stderr=subprocess.DEVNULL)
        self.addCleanup(server.wait)
        self.addCleanup(server.terminate)
        deadline = time.monotonic() + 10
        while True:
            with socket.socket() as client:
                if client.connect_ex(("127.0.0.1", self.port)) == 0:
                    return
            self.assertIsNone(server.poll(), "sshd did not start")
            self.assertLess(time.monotonic(), deadline, "sshd did not listen")
            time.sleep(0.05)

    def run_script(self, script, env):
        return subprocess.run(
            [ACTION / "run.sh"],
            env={
                "PATH": os.environ["PATH"],
                **env,
                "BASTION_HOST": "127.0.0.1",
                "BASTION_PORT": str(self.port),
                "BASTION_USERNAME": getpass.getuser(),
                "BASTION_KEY": (self.dir / "user").read_text(),
                "BASTION_ENVS": ", ".join(env),
                "BASTION_SCRIPT": script,
            },
            stdin=subprocess.DEVNULL,
            capture_output=True,
            text=True,
            timeout=60,
        )

    def test_no_deploy_shows_a_secret(self):
        for (workflow, job), helm_values in DEPLOYS.items():
            with self.subTest(workflow=workflow, job=job):
                for old in self.record.iterdir():
                    old.unlink()
                step = deploy_step(workflow, job)
                self.assertTrue(step["uses"].endswith("/.github/actions/run-on-bastion"), step["uses"])
                self.assertIsNone(SECRET.search(step["with"]["script"]), "secret written into the script")

                # Characters a shell, YAML or helm's --set would each mangle.
                env = {
                    name: f"hidden-{name}-a,b=c\\d 'e' \"f\" $g" if SECRET.search(str(value)) else f"plain-{name}"
                    for name, value in step["env"].items()
                }
                sent = [n for n in re.split(r"[,\s]+", step["with"]["envs"]) if n]
                self.assertEqual(sorted(sent), sorted(env))

                done = self.run_script(step["with"]["script"], env)
                self.assertEqual(done.returncode, 0, done.stderr)

                secrets = [name for name, value in env.items() if value.startswith("hidden-")]
                for seen in ("calls", "processes"):
                    lines = (self.record / seen).read_text().splitlines()
                    self.assertTrue(any("helm upgrade" in line for line in lines), f"{seen} missed helm")
                    # Name the variable only: a process list has no place in a public log.
                    shown = [name for name in secrets if any(f"hidden-{name}-" in line for line in lines)]
                    self.assertEqual(shown, [], f"on a command line, per {seen}")

                credential = (self.record / "git-credential").read_text().splitlines()
                self.assertIn(f"password={env['GH_ACCESS_TOKEN']}", credential)
                received = {
                    path.name.removeprefix("value-"): path.read_text() for path in self.record.glob("value-*")
                }
                self.assertEqual(received, {key: env[name] for key, name in helm_values.items()})

    def test_a_failed_command_fails_the_step(self):
        done = self.run_script("set -e\n(exit 7)\necho reached", {})
        self.assertEqual((done.returncode, done.stdout), (7, ""))


if __name__ == "__main__":
    unittest.main()
