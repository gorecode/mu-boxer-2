import json
import os
import re
import subprocess
import sys
import time
from urllib.request import Request, urlopen


URL = "https://gorecode.github.io/mu-boxer-2/"


def get(path, nonce):
    request = Request(f"{URL}{path}?ci={nonce}", headers={"Cache-Control": "no-cache"})
    with urlopen(request, timeout=10) as response:
        return response.read()


def published_revision(nonce):
    revision = json.loads(get("release-manifest.json", nonce))["revision"]
    if not isinstance(revision, str) or not re.fullmatch(r"[0-9a-f]{40}", revision):
        raise ValueError("Invalid revision in the public Pages manifest")
    return revision


def github_field(path, expression):
    return subprocess.check_output(["gh", "api", path, "--jq", expression], text=True, timeout=20).strip()


def guard(repo, candidate, nonce):
    try:
        published = published_revision(nonce)
    except (OSError, ValueError, KeyError):
        if github_field(f"repos/{repo}/branches/main", ".commit.sha") != candidate:
            raise RuntimeError("Public revision unavailable and candidate is no longer the tip of main")
        return
    if published == candidate:
        return
    ancestry = subprocess.run(["git", "merge-base", "--is-ancestor", published, candidate], timeout=20)
    if ancestry.returncode == 1:
        raise RuntimeError(f"Candidate {candidate} does not advance published revision {published}")
    if ancestry.returncode != 0:
        raise RuntimeError(f"Unable to verify ancestry from published revision {published} to {candidate}")


def verify(candidate, nonce, attempts=8, pause=time.sleep):
    last_observation = "no response"
    for attempt in range(attempts):
        try:
            query = f"{nonce}-{attempt}"
            last_observation = published_revision(query)
            if last_observation == candidate and b"<html" in get("", query).lower():
                print(f"Verified public Pages revision {candidate}")
                return
        except (OSError, ValueError, KeyError) as error:
            last_observation = str(error)
        if attempt + 1 < attempts:
            pause(10)
    raise RuntimeError(f"Public Pages did not serve revision {candidate} and its index: {last_observation}")


if __name__ == "__main__":
    sha = os.environ["GITHUB_SHA"]
    run = f'{os.environ["GITHUB_RUN_ID"]}-{os.environ["GITHUB_RUN_ATTEMPT"]}'
    if sys.argv[1] == "guard":
        guard(os.environ["GITHUB_REPOSITORY"], sha, run)
    elif sys.argv[1] == "verify":
        verify(sha, run)
    else:
        raise SystemExit("Expected guard or verify")
