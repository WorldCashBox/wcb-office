"""Publish the Office chatbot UI snapshot to a Sites checkout, or verify it with --check."""
from argparse import ArgumentParser
from pathlib import Path

parser = ArgumentParser(description=__doc__)
parser.add_argument("sites", type=Path)
parser.add_argument("--check", action="store_true")
args = parser.parse_args()
source = Path(__file__).resolve().parents[1] / "apps/web/src/components/chatbots"
target = args.sites.resolve() / "apps/web/src/components/chatbots"
if not (target.parent / "ActiveSite.tsx").exists():
    parser.error("Expected the WCB Sites repository")
for file in source.iterdir():
    if file.suffix not in {".tsx", ".css"}:
        continue
    copy = target / file.name
    if args.check:
        if not copy.exists() or file.read_text(encoding="utf8") != copy.read_text(encoding="utf8"):
            raise SystemExit(f"Out of sync: {file.name}")
    else:
        target.mkdir(exist_ok=True)
        copy.write_bytes(file.read_bytes())
