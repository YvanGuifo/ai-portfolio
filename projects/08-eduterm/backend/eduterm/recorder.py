"""Enregistrement des sessions au format asciicast v2 (JSON délimité par des sauts de ligne).

Spécification : https://docs.asciinema.org/manual/asciicast/v2/
Ligne 1 = en-tête ; lignes suivantes = événements ``[temps_relatif_s, code, données]`` avec
``"o"`` (sortie), ``"i"`` (entrée) et ``"r"`` (redimensionnement, ``"COLSxROWS"``).
Les fichiers sont lisibles par asciinema-player et par le lecteur intégré au tableau de bord.
"""

from __future__ import annotations

import codecs
import json
import time
from pathlib import Path
from typing import IO


class AsciicastRecorder:
    def __init__(
        self, path: Path, cols: int, rows: int, title: str, record_input: bool = False
    ) -> None:
        self.path = path
        path.parent.mkdir(parents=True, exist_ok=True)
        self._fh: IO[str] | None = path.open("w", encoding="utf-8")
        self._t0 = time.monotonic()
        self._decoder = codecs.getincrementaldecoder("utf-8")(errors="replace")
        self._record_input = record_input
        header = {
            "version": 2,
            "width": cols,
            "height": rows,
            "timestamp": int(time.time()),
            "title": title,
            "env": {"TERM": "xterm-256color", "SHELL": "/bin/bash"},
        }
        self._write(header)

    def _write(self, obj: object) -> None:
        if self._fh is None:
            return
        self._fh.write(json.dumps(obj, ensure_ascii=False) + "\n")

    def _t(self) -> float:
        return round(time.monotonic() - self._t0, 6)

    def output(self, data: bytes) -> None:
        text = self._decoder.decode(data)
        if text:
            self._write([self._t(), "o", text])

    def input(self, data: bytes) -> None:
        if self._record_input:
            self._write([self._t(), "i", data.decode("utf-8", errors="replace")])

    def resize(self, cols: int, rows: int) -> None:
        self._write([self._t(), "r", f"{cols}x{rows}"])

    def flush(self) -> None:
        if self._fh is not None:
            self._fh.flush()

    def close(self) -> None:
        if self._fh is not None:
            tail = self._decoder.decode(b"", final=True)
            if tail:
                self._write([self._t(), "o", tail])
            self._fh.close()
            self._fh = None
