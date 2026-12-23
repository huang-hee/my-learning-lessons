import struct
import tracemalloc
from collections.abc import Callable
from io import BytesIO
from zipfile import ZIP_DEFLATED, BadZipFile, ZipFile

NAME = "xl/workbook.xml"

# region sizes
stream = BytesIO()
with ZipFile(stream, "w", ZIP_DEFLATED) as archive:
    archive.writestr(NAME, b" " * 5_000_000)

packed = stream.getvalue()
with ZipFile(BytesIO(packed)) as archive:
    member = archive.infolist()[0]
    print("压缩包", len(packed), "字节，解压后", member.file_size, "字节")
# endregion sizes


# region readers
def read_all(archive: ZipFile) -> int:
    return len(archive.read(NAME))


def read_chunks(archive: ZipFile) -> int:
    total = 0
    with archive.open(NAME) as source:
        while chunk := source.read(64 * 1024):
            total += len(chunk)
    return total


# endregion readers


def measure(title: str, read: Callable[[ZipFile], int], data: bytes) -> None:
    with ZipFile(BytesIO(data)) as archive:
        tracemalloc.start()
        try:
            result = f"读出 {read(archive)} 字节"
        except BadZipFile as error:
            result = str(error)
        _, peak = tracemalloc.get_traced_memory()
        tracemalloc.stop()
    print(f"{title}：峰值 {peak / 1024 / 1024:.1f} MB，{result}")


# region forged
# 目录和文件头里各登记了一次解压后的大小，把两处都改成 1000。
forged = packed.replace(struct.pack("<I", 5_000_000), struct.pack("<I", 1000))
with ZipFile(BytesIO(forged)) as archive:
    print("改小以后，目录里登记的是", archive.infolist()[0].file_size, "字节")

measure("原文件　整个读", read_all, packed)
measure("原文件　分块读", read_chunks, packed)
measure("改小后　整个读", read_all, forged)
measure("改小后　分块读", read_chunks, forged)
# endregion forged
