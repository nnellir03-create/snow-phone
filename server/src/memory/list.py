"""Read structured bucket metadata unavailable through MCP pulse. Never read letters."""
import json
import hashlib
import os
import sys
from pathlib import Path
import yaml

vault = Path(os.environ["OMBRE_BUCKETS_DIR"]).resolve(strict=True)
# Use the safe libyaml implementation when available for large account vaults.
loader = getattr(yaml, "CSafeLoader", yaml.SafeLoader) if "--fast" in sys.argv else yaml.SafeLoader

def parse(data, name, automatic=False):
    _, front, body = data.decode("utf8").replace("\r\n", "\n").replace("\r", "\n").split("---\n", 2)
    meta = yaml.load(front, Loader=loader)
    if meta.get("type") not in ("dynamic", "permanent", "archive") or meta.get("author"):
        return None
    if automatic and (meta.get("dont_surface") or meta.get("digested") or meta["type"] == "archive"):
        return None
    return dict(id=meta["id"], title=meta.get("title") or meta["name"],
                domain=meta.get("domain", []), tags=meta.get("tags", []),
                importance=meta.get("importance", 5), content=body.strip(),
                anchor=bool(meta.get("anchor")), pinned=bool(meta.get("pinned")),
                hidden=bool(meta.get("dont_surface")), archived=name == "archive",
                created=str(meta.get("created", "")))


def files(directory):
    with os.scandir(directory) as entries:
        for entry in entries:
            if entry.is_symlink():
                raise ValueError("Invalid bucket path")
            if entry.is_dir(follow_symlinks=False):
                yield from files(entry.path)
            elif entry.name.endswith(".md") and entry.is_file(follow_symlinks=False):
                yield entry


def changes(previous):
    # Only file identities survive a poll in this process. No query or chat
    # text is ever sent here. No index is written into the account vault.
    current, changed = {}, []
    for name in ("dynamic", "permanent"):
        directory = vault / name
        if not directory.exists():
            continue
        if directory.resolve(strict=True) != directory:
            raise ValueError("Invalid bucket directory")
        for entry in files(directory):
            info = entry.stat(follow_symlinks=False)
            if info.st_nlink != 1:
                raise ValueError("Invalid link count")
            path = entry.path
            key = (info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns)
            current[path] = key
            if previous.get(path) == key:
                continue
            with open(path, "rb") as source:
                if not os.path.samestat(info, os.fstat(source.fileno())):
                    raise ValueError("Changed bucket")
                data = source.read()
            try:
                row = parse(data, name, True)
                if row and (not isinstance(row["id"], str) or not isinstance(row["title"], str)
                            or not isinstance(row["domain"], list) or not isinstance(row["tags"], list)
                            or not all(isinstance(x, str) for x in row["domain"] + row["tags"])):
                    row = None
            except (ValueError, KeyError, AttributeError, TypeError, yaml.YAMLError):
                # Drop the previous version as well. Invalid path/ownership
                # and filesystem errors above still reject the whole read.
                row = None
            changed.append((path, hashlib.sha256(data).hexdigest(), row))
    print(json.dumps([list(previous.keys() - current.keys()), changed], default=str, ensure_ascii=False), flush=True)
    return current


if "--changes" in sys.argv:
    known = {}
    for command in sys.stdin:
        if command.strip() != "refresh":
            break
        known = changes(known)
else:
    records = []
    for name in ("dynamic", "permanent", "archive"):
        for path in (vault / name).rglob("*.md"):
            if path.resolve(strict=True) != path or path.stat().st_nlink != 1:
                raise ValueError("Invalid bucket path")
            data = path.read_bytes()
            row = parse(data, name)
            if row:
                if "--sources" in sys.argv:
                    records.append((str(path), hashlib.sha256(data).hexdigest(), row))
                else:
                    records.append(row)
    print(json.dumps(records, default=str))
