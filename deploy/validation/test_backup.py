from backup import *


def reject(pin, key):
    try:
        transfer("restore", sealed, pin, key, plain, target)
    except SystemExit:
        return
    raise RuntimeError("unexpected acceptance")


with tempfile.TemporaryDirectory() as temp:
    root = Path(temp)
    for n in ("ok", "wrong"):
        subprocess.run(["openssl", "req", "-newkey", "rsa:3072", "-nodes", "-x509",
                        "-days", "1", "-subj", "/CN=synthetic", "-keyout", str(root/n),
                        "-out", str(root/(n+".crt"))], check=True, stderr=subprocess.DEVNULL)
        (root/n).chmod(0o400)
    test = root/"sample"
    test.write_bytes(b"synthetic")
    sums = root/"SHA256SUMS"
    sums.write_text(digest(test.read_bytes()) + "  sample\n")
    src, sealed, target = root/"input.tar.gz", root/"data.cms", root/"new"
    with tarfile.open(src, "w:gz") as t:
        for f in (test, sums):
            t.add(f, f.name)
    cert, key = root/"ok.crt", root/"ok"
    plain = digest(src.read_bytes())
    pin = transfer("seal", src, plain, cert, digest(cert.read_bytes()), sealed)
    reject(pin, root/"wrong")
    data = sealed.read_bytes()
    for pos in (0, len(data)//2, -1):
        bad = bytearray(data)
        bad[pos] ^= 1
        sealed.write_bytes(bad)
        reject(digest(bad), key)
    sealed.write_bytes(data[:-8])
    reject(digest(data[:-8]), key)
    sealed.write_bytes(data)
    if target.exists():
        raise RuntimeError("unexpected output")
    transfer("restore", sealed, pin, key, plain, target)
    reject(pin, key)
    if (target/"verified/sample").read_bytes() != test.read_bytes():
        raise RuntimeError("mismatch")
    print("roundtrip, wrong key, three mutations, truncation and overwrite PASS")
