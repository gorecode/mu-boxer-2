import json
import os
import subprocess
import sys
from pathlib import Path, PurePosixPath


EVIDENCE_DIR = "docs/design/"
EVIDENCE_TYPES = {".gif", ".jpg", ".jpeg", ".mp4", ".png", ".webm", ".webp"}
DOCS_EXCLUDED = {"docs/AGENT_FACTORY.md", "docs/SWARM_WORKER_QUICKSTART.md"}
SMOKE = ("fight-versus-acceptance.spec.ts", "game-mobile-fight.spec.ts")
LOCALE_TEST = "i18n-page.spec.ts"
LOCALIZATION = {
    "scene-lab/src/i18n/resources.en.ts", "scene-lab/src/i18n/resources.ts",
    "scene-lab/tests/i18n.test.ts", f"scene-lab/tests/{LOCALE_TEST}",
}
WITNESSES = {
    "fight-versus-acceptance.spec.ts": (
        "desktop", "the versus route launches boxer versus worker, accepts keyboard input and reaches a knockout",
    ),
    "game-mobile-fight.spec.ts": ("desktop", "landscape phone shows the arena, HUD and primary touch actions together"),
    LOCALE_TEST: ("desktop", "game shell starts in russian, switches to english in Settings, survives reload and switches back"),
}
RELEASE_WITNESSES = {
    "fight-versus-acceptance.spec.ts": WITNESSES["fight-versus-acceptance.spec.ts"],
    "fight-replay.spec.ts": ("desktop", "the DEV replay page imports a valid technical recording and replays it identically"),
    "replay-import-race.spec.ts": ("desktop", "a slower replay read cannot replace a newer recording or its seek position"),
    "grandma-release.spec.ts": ("desktop", "replay host reproduces a recorded Grandma fight with matching verification and identity (#1020)"),
}


def documentation(path):
    name = PurePosixPath(path)
    if path.startswith("docs/verification/"):
        return path == "docs/verification/README.md"
    if path.startswith(EVIDENCE_DIR) and name.suffix.lower() in EVIDENCE_TYPES:
        return True
    return name.suffix == ".md" and (
        path == "scene-lab/README.md" or
        path.startswith("docs/") and path not in DOCS_EXCLUDED or
        len(name.parts) == 1 and name.name not in {"AGENTS.md", "CLAUDE.md"}
    )


def select_profile(files):
    if not files:
        return "full", []
    runtime = [path for path in files if not documentation(path)]
    if not runtime:
        return "docs-only", []
    if set(runtime) <= LOCALIZATION:
        return "targeted", sorted((*SMOKE, LOCALE_TEST))
    return "full", []


def passed_cases(report):
    for spec in report.get("specs", []):
        for test in spec["tests"]:
            if test["expectedStatus"] == "passed" and test["status"] in {"expected", "flaky"}:
                yield spec["file"], test["projectName"], spec["title"]
    for suite in report.get("suites", []):
        yield from passed_cases(suite)


def verify_targeted(evidence, sha, specs, witnesses=WITNESSES):
    if not isinstance(evidence, dict) or evidence.get("sha") != sha or evidence.get("specs") != specs:
        raise ValueError("different candidate or test selection")
    if not specs or evidence.get("exitCode") != 0:
        raise ValueError("empty or failed run")
    report = evidence.get("playwright")
    if not isinstance(report, dict) or report.get("errors") != [] or report.get("stats", {}).get("unexpected") != 0:
        raise ValueError("invalid or failing Playwright report")
    passed = set(passed_cases(report))
    for file in specs:
        if (file, *witnesses[file]) not in passed:
            raise ValueError(f"missing passed browser witness in {file}")


def run_targeted(classification, output):
    candidate = json.loads(classification.read_text())
    sha, specs = candidate["sha"], candidate["specs"]
    if sha != os.environ["GITHUB_SHA"] or specs != sorted((*SMOKE, LOCALE_TEST)):
        raise ValueError("unexpected targeted browser selection")
    run_browser(sha, specs, output, WITNESSES)


def run_browser(sha, specs, output, witnesses, options=()):
    report = output.with_name("playwright.json").resolve()
    report.parent.mkdir(parents=True, exist_ok=True)
    result = subprocess.run(
        ["node", "node_modules/@playwright/test/cli.js", "test", "--workers=2", "--reporter=list,json",
         *options,
         *(f"(?:^|/){file.replace('.', '[.]')}$" for file in specs)],
        cwd="scene-lab", env={**os.environ, "PLAYWRIGHT_JSON_OUTPUT_FILE": str(report)},
    )
    evidence = {"sha": sha, "specs": specs, "exitCode": result.returncode,
                "playwright": json.loads(report.read_text()) if report.exists() else None}
    output.write_text(json.dumps(evidence) + "\n")
    verify_targeted(evidence, sha, specs, witnesses)


if __name__ == "__main__":
    run_targeted(Path(sys.argv[1]), Path(sys.argv[2]))
