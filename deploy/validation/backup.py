"""Offline Linux TEST only. Use independently authenticated SHA-256 pins."""
from pathlib import Path
import hashlib, io, os, stat, subprocess, sys, tarfile, tempfile


def require(value):
    if not value:
        raise SystemExit("Rejected backup or destination")


def digest(data):
    return hashlib.sha256(data).hexdigest()


def transfer(action, source, pin, key, key_pin, target):
    os.umask(0o077)
    require(action in ("seal", "restore") and not os.path.lexists(target))
    require(key.is_file() and key.resolve() == key.absolute())
    require(target.parent.resolve() == target.absolute().parent)
    require(source.is_file() and source.stat().st_size < 100 * 1024**2)
    data = source.read_bytes()
    require(digest(data) == pin)
    if action == "seal":
        require(digest(key.read_bytes()) == key_pin)
        args = ["-encrypt", "-binary", "-aes-256-gcm", "-outform", "DER",
                "-recip", str(key), "-keyopt", "rsa_padding_mode:oaep",
                "-keyopt", "rsa_oaep_md:sha256", "-keyopt", "rsa_mgf1_md:sha256"]
    else:
        require(key.stat().st_uid == os.getuid() and stat.S_IMODE(key.stat().st_mode) == 0o400)
        args = ["-decrypt", "-binary", "-inform", "DER", "-inkey", str(key)]
    result = subprocess.run(["openssl", "cms", *args], input=data,
                            capture_output=True, timeout=20)
    require(result.returncode == 0)
    payload = result.stdout
    if action == "seal":
        with target.open("xb") as out:
            out.write(payload)
        return digest(payload)
    require(digest(payload) == key_pin)
    # Verify every member in private staging before publishing to a fresh path.
    with tempfile.TemporaryDirectory(dir=target.parent) as tmp:
        root = Path(tmp)
        with tarfile.open(fileobj=io.BytesIO(payload), mode="r:gz") as archive:
            items = archive.getmembers()
            require(len(items) < 1024 and sum(m.size for m in items) < 96 * 1024**2)
            for m in items:
                require((m.isdir() or m.isreg()) and not Path(m.name).is_absolute()
                        and ".." not in Path(m.name).parts)
            archive.extractall(root, filter="data")
        manifest = root / "SHA256SUMS"
        paths = {p.relative_to(root).as_posix() for p in root.rglob("*")
                 if p.is_file() and p != manifest}
        require(paths)
        for row in manifest.read_text().splitlines():
            expected, name = row.split("  ", 1)
            name = name.removeprefix("./")
            require(name in paths and digest((root / name).read_bytes()) == expected)
            paths.remove(name)
        require(not paths)
        target.mkdir(mode=0o700)
        root.rename(target / "verified")
    return digest(payload)


if __name__ == "__main__":
    mode, src, sha, credential, expected, dest = sys.argv[1:]
    print(transfer(mode, Path(src), sha, Path(credential), expected, Path(dest)))
