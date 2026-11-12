#!/usr/bin/env python3
"""One command to get Before the Bounce running from a fresh checkout.

    python run.py

The script is deliberately stdlib-only so it works before anything is
installed. It performs the steps a reviewer would otherwise do by hand,
skips any step that is already done, and then serves the application:

    1. install the Python package and its dependencies
    2. clone the SkillCorner basketball open data (never committed here)
    3. build the compact caches the API reads
    4. build the React bundle
    5. start FastAPI on http://127.0.0.1:8000

Use --help to see how to skip steps, point at an existing dataset, or change
the port.
"""

from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent
DATASET_URL = "https://github.com/SkillCorner/opendata-basketball.git"
DATASET_DIR = PROJECT_ROOT / "data" / "opendata-basketball"
PREPARED_DIR = PROJECT_ROOT / "prepared_data"
FRONTEND_DIR = PROJECT_ROOT / "frontend"
DIST_DIR = FRONTEND_DIR / "dist"
GAMES = 10


def step(message: str) -> None:
    print(f"\n==> {message}", flush=True)


def run(command: list[str], cwd: Path | None = None) -> None:
    printable = " ".join(command)
    print(f"    $ {printable}", flush=True)
    result = subprocess.run(command, cwd=cwd)
    if result.returncode != 0:
        raise SystemExit(
            f"\nCommand failed with exit code {result.returncode}:\n    {printable}\n"
        )


def require(executable: str, reason: str) -> str:
    found = shutil.which(executable)
    if not found:
        raise SystemExit(
            f"\n{executable!r} was not found on PATH. It is needed to {reason}.\n"
            "Install it, or see the README for the Docker route, which needs no "
            "local toolchain."
        )
    return found


def python_dependencies_present() -> bool:
    try:
        import fastapi  # noqa: F401
        import pandas  # noqa: F401
        import uvicorn  # noqa: F401
    except ImportError:
        return False
    return True


def project_virtualenv_python() -> Path | None:
    """The project's own `.venv` interpreter, if one exists and is not this one."""
    for relative in ("Scripts/python.exe", "bin/python"):
        candidate = PROJECT_ROOT / ".venv" / relative
        if candidate.is_file() and candidate.resolve() != Path(sys.executable).resolve():
            return candidate
    return None


def rerun_in_project_virtualenv() -> None:
    """Hand over to `.venv` when this interpreter lacks the dependencies.

    Without this, a terminal whose `python` is the system interpreter would
    install into it, or fail on `--skip-install`, although the project already
    has a prepared environment next to this script.
    """
    if python_dependencies_present():
        return
    interpreter = project_virtualenv_python()
    if interpreter is None:
        return
    print(f"\n==> Using the project environment at {interpreter.parent.parent}", flush=True)
    raise SystemExit(subprocess.run([str(interpreter), str(Path(__file__).resolve()), *sys.argv[1:]]).returncode)


def install_python_dependencies() -> None:
    if python_dependencies_present():
        print("    already installed")
        return
    run([sys.executable, "-m", "pip", "install", "--editable", "."], cwd=PROJECT_ROOT)
    if not python_dependencies_present():
        raise SystemExit(
            "\nThe dependencies installed but could not be imported. If you are "
            "using a virtual environment, activate it and rerun this script."
        )


def dataset_root(explicit: Path | None) -> Path:
    if explicit is not None:
        return explicit.expanduser().resolve()
    configured = os.environ.get("BEFORE_THE_BOUNCE_DATA")
    if configured:
        return Path(configured).expanduser().resolve()
    return DATASET_DIR / "data"


def dataset_is_complete(root: Path) -> bool:
    matches = root / "matches"
    if not (root / "matches.json").is_file() or not matches.is_dir():
        return False
    return len([child for child in matches.iterdir() if child.is_dir()]) >= GAMES


def ensure_dataset(root: Path) -> Path:
    if dataset_is_complete(root):
        print(f"    found {root}")
        return root
    if root != DATASET_DIR / "data":
        raise SystemExit(
            f"\nNo SkillCorner basketball data in {root}.\n"
            "That path came from --data-root or BEFORE_THE_BOUNCE_DATA, so this "
            "script will not overwrite it. Point it at an existing "
            "opendata-basketball/data directory, or unset it to let this script "
            "clone the dataset itself."
        )
    require("git", "clone the competition dataset")
    require("git-lfs", "fetch the Git LFS tracking files")
    print(
        "    cloning the dataset (about 400 MB of Git LFS tracking files, "
        "this takes a few minutes)"
    )
    DATASET_DIR.parent.mkdir(parents=True, exist_ok=True)
    if DATASET_DIR.exists():
        run(["git", "lfs", "pull"], cwd=DATASET_DIR)
    else:
        run(["git", "clone", "--depth", "1", DATASET_URL, str(DATASET_DIR)])
    if not dataset_is_complete(root):
        raise SystemExit(
            f"\nThe clone finished but {root} is still incomplete. Check that "
            "Git LFS is initialised (`git lfs install`) and rerun."
        )
    return root


def caches_are_complete() -> bool:
    required = ["choices.pkl.gz", "shot_outcomes.pkl.gz", "chance_points.pkl.gz"]
    if not all((PREPARED_DIR / name).is_file() for name in required):
        return False
    tracking = list(PREPARED_DIR.glob("tracking_full_*.pkl.gz"))
    return len(tracking) >= GAMES


def ensure_caches(root: Path) -> None:
    if caches_are_complete():
        print(f"    found {PREPARED_DIR}")
        return
    print("    building compact caches from the raw tracking (a few minutes)")
    run(
        [
            sys.executable,
            str(PROJECT_ROOT / "scripts" / "prepare_web_data.py"),
            "--data-root",
            str(root),
            "--output",
            str(PREPARED_DIR),
        ],
        cwd=PROJECT_ROOT,
    )


def ensure_frontend() -> None:
    if (DIST_DIR / "index.html").is_file():
        print(f"    found {DIST_DIR}")
        return
    npm = require("npm", "build the React frontend")
    if not (FRONTEND_DIR / "node_modules").is_dir():
        run([npm, "ci"], cwd=FRONTEND_DIR)
    run([npm, "run", "build"], cwd=FRONTEND_DIR)
    if not (DIST_DIR / "index.html").is_file():
        raise SystemExit("\nThe frontend build produced no dist/index.html.")


def serve(root: Path, host: str, port: int, reload: bool) -> None:
    import uvicorn

    os.environ["BEFORE_THE_BOUNCE_DATA"] = str(root)
    print(f"\nOpen http://{host}:{port}\n", flush=True)
    uvicorn.run("backend.main:app", host=host, port=port, reload=reload)


def main() -> None:
    parser = argparse.ArgumentParser(
        description=__doc__,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument("--host", default="127.0.0.1", help="default: 127.0.0.1")
    parser.add_argument("--port", type=int, default=8000, help="default: 8000")
    parser.add_argument(
        "--data-root",
        type=Path,
        default=None,
        help="an existing opendata-basketball/data directory to use as is",
    )
    parser.add_argument("--reload", action="store_true", help="reload the API on code changes")
    parser.add_argument("--skip-install", action="store_true", help="assume dependencies are installed")
    parser.add_argument("--skip-frontend", action="store_true", help="assume frontend/dist is current")
    parser.add_argument("--setup-only", action="store_true", help="prepare everything but do not serve")
    args = parser.parse_args()
    rerun_in_project_virtualenv()

    if args.skip_install:
        if not python_dependencies_present():
            raise SystemExit(
                "\n--skip-install was given, but this Python cannot import the dependencies.\n"
                "Run `python run.py` without it, or use the interpreter of your virtual environment."
            )
        print("\n==> Skipping dependency install")
    else:
        step("Python dependencies")
        install_python_dependencies()

    step("SkillCorner basketball open data")
    root = ensure_dataset(dataset_root(args.data_root))

    step("Compact caches")
    ensure_caches(root)

    if args.skip_frontend:
        print("\n==> Skipping frontend build")
    else:
        step("React frontend")
        ensure_frontend()

    if args.setup_only:
        print("\nSetup complete. Start the API with `python run.py --skip-install`.")
        return

    step("FastAPI")
    serve(root, args.host, args.port, args.reload)


if __name__ == "__main__":
    main()
