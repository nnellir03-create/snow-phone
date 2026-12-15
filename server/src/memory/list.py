"""Read structured bucket metadata unavailable through MCP pulse. Never read letters."""
import json
import os
from pathlib import Path
import yaml

vault = Path(os.environ["OMBRE_BUCKETS_DIR"]).resolve(strict=True)
records = []
for name in ("dynamic", "permanent", "archive"):
    for path in (vault / name).rglob("*.md"):
        if path.resolve(strict=True) != path or path.stat().st_nlink != 1:
            raise ValueError("Invalid bucket path")
        _, front, body = path.read_text(encoding="utf8").split("---\n", 2)
        meta = yaml.safe_load(front)
        if meta.get("type") not in ("dynamic", "permanent", "archive") or meta.get("author"):
            continue
        records.append(dict(id=meta["id"], title=meta.get("title") or meta["name"],
                            domain=meta.get("domain", []), tags=meta.get("tags", []),
                            importance=meta.get("importance", 5), content=body.strip(),
                            anchor=bool(meta.get("anchor")), pinned=bool(meta.get("pinned")),
                            hidden=bool(meta.get("dont_surface")), archived=name == "archive",
                            created=str(meta.get("created", ""))))
print(json.dumps(records, default=str))
