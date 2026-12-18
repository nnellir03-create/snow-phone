"""Forward a protected Unix socket to one paired desktop over userspace Tailscale."""
import asyncio
import ipaddress
import os
import pathlib
import stat
import struct

peer = ipaddress.IPv4Address(os.environ["QWEN_PEER"])
if peer not in ipaddress.IPv4Network("100.64.0.0/10"):
    raise ValueError("Expected a Tailscale address")
path = pathlib.Path("/run/sp-qwen/asr.sock")
slots = asyncio.Semaphore(4)


async def pipe(source, dest):
    while data := await source.read(65536):
        dest.write(data)
        await dest.drain()
    if dest.can_write_eof():
        dest.write_eof()


async def forward(reader, writer):
    upstream = None
    try:
        if slots.locked():
            return
        async with slots, asyncio.timeout(55):
            remote, upstream = await asyncio.open_connection("127.0.0.1", 1055)
            upstream.write(bytes([5, 1, 0]))
            if await remote.readexactly(2) != bytes([5, 0]):
                return
            upstream.write(bytes([5, 1, 0, 1]) + peer.packed + struct.pack("!H", 18765))
            if (await remote.readexactly(10))[:4] != bytes([5, 0, 0, 1]):
                return
            async with asyncio.TaskGroup() as tasks:
                tasks.create_task(pipe(reader, upstream))
                tasks.create_task(pipe(remote, writer))
    except (OSError, EOFError, ExceptionGroup):
        pass
    finally:
        writer.close()
        if upstream:
            upstream.close()


async def main():
    os.umask(0o077)
    if path.exists():
        entry = path.lstat()
        if not stat.S_ISSOCK(entry.st_mode) or entry.st_uid != os.getuid():
            raise ValueError("Unexpected socket path")
        path.unlink()
    server = await asyncio.start_unix_server(forward, path, backlog=4)
    async with server:
        await server.serve_forever()


asyncio.run(main())
