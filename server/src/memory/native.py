"""Use OB 3.6.14's Dashboard handlers privately inside one character's lease."""

import asyncio
import contextlib
import json
import os
from pathlib import Path
import re
import sys
import tempfile
from urllib.parse import urlencode


class InvalidAction(Exception):
    pass


async def role_mail(manager, args):
    """Use the AI side only. Never send a rendered MCP envelope to a model."""
    from tools.plan.core import letter_write, letter_lock_state, safe_letter_metadata
    from tools import _runtime
    from ombrebrain.storage.letter_lock import is_letter_bucket

    if args["action"] == "roleLetter":
        import logging
        _runtime.init(bucket_mgr=manager, logger=logging.getLogger("role_mail"))
        title, content, author = args["title"].strip(), args["content"].strip(), args["writer"].strip()
        if (not title or len(title) > 120 or not author
                or author.casefold() in {"user", "human", "human-side"}):
            raise InvalidAction()
        await letter_write(author="ai", ai_name=author, title=title, content=content, lock_type="none")
        # Native letter_write can return a success string even after metadata
        # persistence failed. Confirm the ID captured by THIS invocation's create.
        bid = manager.created_id
        saved = await manager.get(bid) if bid else None
        meta = (saved or {}).get("metadata") or {}
        if (not saved or not is_letter_bucket(saved) or saved["id"] != bid
                or meta.get("locked_by") != "ai" or meta.get("lock_type") != "none"
                or meta.get("author") != author or meta.get("title") != title
                or saved.get("content") != content):
            raise ValueError()
        return {"id": bid, "created": True, "ok": True}

    query = args["query"].strip().casefold()
    rows = []
    for bucket in await manager.list_all():
        meta = bucket["metadata"]
        if (meta.get("deleted_at") or meta.get("tombstone") or meta.get("dont_surface")
                or meta.get("lock_type") not in (None, "none", "timed", "permanent")):
            continue
        state = letter_lock_state(bucket, "ai")
        # Also exclude the AI's own sealed letters. A private chat response
        # must not reveal their text to the recipient ahead of the unlock date.
        if state["locked"] or state["lock_type"] != "none":
            continue
        record = safe_letter_metadata(bucket, "ai")
        if record["locked"] or record["lock_type"] != "none":
            continue
        row = {k: record[k] for k in ("title", "author", "date", "locked", "lock_type")}
        row["content"] = bucket["content"]
        if query and not any(query in row[k].casefold() for k in ("title", "author", "content")):
            continue
        rows.append((record["created"], row))
    rows.sort(key=lambda pair: (pair[1]["date"], pair[0]), reverse=True)
    return {"letters": [row for _, row in rows[:10]]}


class Routes:
    """Register callables only. No transport, listener or public Dashboard."""
    def __init__(self):
        self.handlers = {}

    def custom_route(self, path, methods):
        def bind(handler):
            for method in methods:
                self.handlers[method, path] = handler
            return handler
        return bind


async def run(args):
    server = Path(sys.argv[1]).resolve(strict=True)
    vault = Path(os.environ["OMBRE_BUCKETS_DIR"])
    if (server.name != "server.py" or server.with_name("VERSION").read_text().strip() != "3.6.14"
            or vault != Path.cwd() / "vault" or vault.resolve(strict=True) != vault):
        raise ValueError()
    sys.path.insert(0, str(server.parent))
    from bucket_manager import BucketManager
    from ombrebrain.storage.letter_lock import is_letter_bucket
    from starlette.requests import Request
    from web import _shared, letters, search

    action = args["action"]
    allow = frozenset(args["ids"]) if action in ("network", "breath") else None
    for folder in (("letters", "_ledger") if allow is None else ("dynamic", "permanent")):
        if (vault / folder).resolve() != vault / folder:
            raise ValueError()

    class ScopedManager(BucketManager):
        created_id = None

        async def create(self, *pos, **kwargs):
            self.created_id = await super().create(*pos, **kwargs)
            return self.created_id

        # Only the server supplies ids, after checking review, role and receipts.
        # Avoid parsing unrelated bodies in the first place, then verify the id
        # in the metadata as well. A letter operation only sees the letters tree.
        def _iter_md_files(self, dirs):
            scope = {self.letter_dir} if allow is None else {self.dynamic_dir, self.permanent_dir}
            for folder, filename, path in super()._iter_md_files([d for d in dirs if d in scope]):
                stem = filename[:-3]
                if allow is not None and stem not in allow and stem.rsplit("_", 1)[-1] not in allow:
                    continue
                if Path(path).resolve(strict=True) != Path(path) or os.stat(path).st_nlink != 1:
                    raise ValueError()
                yield folder, filename, path

        async def list_all(self, include_archive=False):
            rows = await super().list_all(include_archive=False)
            if allow is None:
                return [b for b in rows if is_letter_bucket(b)]
            approved = []
            for row in rows:
                meta = row["metadata"]
                if (row["id"] not in allow or is_letter_bucket(row) or meta.get("author")
                        or meta.get("type") not in ("dynamic", "permanent") or meta.get("deleted_at")
                        or meta.get("dont_surface") or meta.get("tombstone")):
                    continue
                # Snow Phone's write receipts and date metadata aren't concepts.
                tags = meta.get("tags") or []
                if isinstance(tags, str):
                    tags = tags.split(",")
                meta["tags"] = [tag for tag in tags if isinstance(tag, str) and not re.fullmatch(
                    r"n[0-9a-f]{16}|date:[0-9]{4}-[0-9]{2}-[0-9]{2}", tag.strip().lstrip("#"))]
                approved.append(row)
            return approved

    manager = ScopedManager({"buckets_dir": str(vault), "embedding": {"enabled": False}})
    if action in ("roleLetters", "roleLetter"):
        return await role_mail(manager, args)
    routes = Routes()
    query, params, body = {}, {}, {}
    if allow is not None:
        search.register(routes)
        method = "GET"
        if action == "network":
            path = "/api/network"
            query["mode"] = "concept"
        else:
            path = "/api/breath-debug"
            query["q"] = args["query"]
            query.update({k: args[k] for k in ("valence", "arousal") if k in args})
    else:
        letters.register(routes)
        if action == "letters":
            method, path = "GET", "/api/letters"
        elif action in ("letter", "letterLock"):
            body.update(lock_type=args.get("lockType", "none"), unlock_date=args.get("unlockDate", ""))
            if action == "letter":
                method, path = "POST", "/api/letter"
                body.update(author="user", user_name=args.get("writer", ""),
                            content=args["text"], title=args["title"])
            else:
                method, path = "PATCH", "/api/letter/{letter_id}"
                params["letter_id"] = args["id"]
        else:
            raise InvalidAction()

    async def receive():
        return {"type": "http.request", "body": json.dumps(body).encode()}

    # The owner is authenticated by Fastify. Give this invocation its own
    # short-lived Dashboard session, never reading or modifying the vault's
    # Dashboard session database or passing a session back to the caller.
    with tempfile.TemporaryDirectory(dir=Path.cwd()) as temp:
        _shared.init({"buckets_dir": temp})
        _shared.init_runtime(bucket_mgr=manager)
        cookie = "ombre_session=" + _shared._create_session()
        request = Request({"type": "http", "method": method, "path": path, "path_params": params,
                           "query_string": urlencode(query).encode(), "headers": [(b"cookie", cookie.encode())]},
                          receive)
        response = await routes.handlers[method, path](request)
    if response.status_code in (400, 403, 404, 409, 422):
        raise InvalidAction()
    if response.status_code != 200:
        raise ValueError()
    data = json.loads(response.body)
    if action == "network":
        return data
    if action == "breath":
        return {"threshold": data["threshold"], "total_candidates": data["total_candidates"],
                "passed_count": data["passed_count"],
                "results": [{k: r[k] for k in ("id", "scores", "normalized", "passed_threshold")}
                            for r in data["results"]]}
    if action == "letters":
        keys = ("id", "author", "user_name", "writer_name", "date", "created",
                "lock_type", "unlock_date", "locked", "lock_owner")
        return {"letters": [{k: row[k] for k in keys + (() if row["locked"] else ("title", "content"))}
                            for row in data["letters"]]}
    if data.get("ok") is not True:
        raise ValueError()
    saved = await manager.get(data["id"])
    meta = (saved or {}).get("metadata") or {}
    if (not saved or not is_letter_bucket(saved) or meta.get("locked_by") != "human"
            or meta.get("lock_type") != body["lock_type"]
            or (meta.get("unlock_date") or None) != (data["unlock_date"] or None)
            or (action == "letter" and meta.get("author") != "user")):
        raise ValueError()
    return {"ok": True, "id": data["id"]}


if __name__ == "__main__":
    try:
        with contextlib.redirect_stdout(sys.stderr):
            result = asyncio.run(run(json.load(sys.stdin)))
        print(json.dumps(result, allow_nan=False))
    except InvalidAction:
        sys.exit(2)
    except Exception:
        sys.exit(1)
