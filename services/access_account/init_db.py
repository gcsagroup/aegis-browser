"""新建仅供本机账户服务使用的数据库，拒绝接管或转换既有库。"""

import argparse
from contextlib import closing
import os
from pathlib import Path
import sqlite3


def initialize(path):
    schema = Path(__file__).with_name("schema.sql").read_text(encoding="utf-8")
    # 独占创建失败时不连接 SQLite，避免误改在线库的持久日志模式。
    os.close(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600))
    with closing(sqlite3.connect(path)) as db:
        if db.execute("PRAGMA journal_mode=WAL").fetchone() != ("wal",):
            raise RuntimeError("当前存储不支持 WAL，停止建库")
        db.execute("PRAGMA synchronous=FULL")
        db.executescript(schema)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("database", type=Path)
    initialize(parser.parse_args().database)
