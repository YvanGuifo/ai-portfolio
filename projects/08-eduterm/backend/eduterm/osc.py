"""Extraction des événements « commande » émis par l'intégration shell de l'image étudiante.

Le fichier ``student-image/eduterm.sh`` installe un ``PROMPT_COMMAND`` qui, avant chaque invite,
écrit une séquence d'échappement OSC (Operating System Command) privée :

    ESC ] 6973 ; <n° historique> ; <code retour> ; <base64(cwd)> ; <base64(commande)> BEL

Les terminaux (dont xterm.js) ignorent les OSC inconnues, mais on les retire du flux de toute façon
pour que l'enregistrement et l'affichage restent propres. Une séquence peut être coupée entre deux
paquets réseau : l'analyseur est donc à états et conserve un tampon partiel entre deux appels.

Limite assumée : la capture repose sur la coopération du shell. Un étudiant peut la désactiver
(``unset PROMPT_COMMAND``). C'est un outil de suivi pédagogique, pas un dispositif forensique ;
l'enregistrement asciicast brut reste disponible en complément.
"""

from __future__ import annotations

import base64
import binascii
from dataclasses import dataclass

OSC_PREFIX = b"\x1b]6973;"
BEL = b"\x07"
ST = b"\x1b\\"
MAX_OSC_LEN = 16 * 1024  # au-delà, ce n'est pas une séquence légitime : on la rend telle quelle


@dataclass(frozen=True)
class CommandRecord:
    hist_no: int
    exit_code: int
    cwd: str
    command: str


def _b64(s: bytes) -> str:
    return base64.b64decode(s, validate=True).decode("utf-8", errors="replace")


def parse_payload(payload: bytes) -> CommandRecord | None:
    parts = payload.split(b";")
    if len(parts) != 4:
        return None
    try:
        return CommandRecord(
            hist_no=int(parts[0]),
            exit_code=int(parts[1]),
            cwd=_b64(parts[2]),
            command=_b64(parts[3]).strip(),
        )
    except (ValueError, binascii.Error):
        return None


class OscCommandExtractor:
    """Filtre un flux d'octets : renvoie (sortie nettoyée, commandes extraites)."""

    def __init__(self) -> None:
        self._pending = b""

    def feed(self, data: bytes) -> tuple[bytes, list[CommandRecord]]:
        buf = self._pending + data
        self._pending = b""
        out = bytearray()
        records: list[CommandRecord] = []
        i = 0
        while True:
            start = buf.find(OSC_PREFIX, i)
            if start < 0:
                # Garder une éventuelle amorce de préfixe en fin de tampon.
                tail = _partial_prefix_len(buf, i)
                out += buf[i : len(buf) - tail]
                self._pending = buf[len(buf) - tail :] if tail else b""
                break
            out += buf[i:start]
            body_start = start + len(OSC_PREFIX)
            end_bel = buf.find(BEL, body_start)
            end_st = buf.find(ST, body_start)
            ends = [(e, len(t)) for e, t in ((end_bel, BEL), (end_st, ST)) if e >= 0]
            if not ends:
                if len(buf) - start > MAX_OSC_LEN:
                    out += buf[start:]  # séquence anormale : on abandonne le filtrage
                else:
                    self._pending = buf[start:]
                break
            end, term_len = min(ends)
            rec = parse_payload(buf[body_start:end])
            if rec is not None:
                records.append(rec)
            i = end + term_len
        return bytes(out), records


def _partial_prefix_len(buf: bytes, start: int) -> int:
    """Longueur du plus long suffixe de buf[start:] qui est un préfixe strict de OSC_PREFIX."""
    max_k = min(len(OSC_PREFIX) - 1, len(buf) - start)
    for k in range(max_k, 0, -1):
        if buf.endswith(OSC_PREFIX[:k]):
            return k
    return 0


class CommandDeduplicator:
    """Ne retient que les nouvelles entrées d'historique.

    Le PROMPT_COMMAND s'exécute à chaque invite, y compris après une ligne vide (il répète alors
    le dernier numéro d'historique) et à la première invite d'un shell (numéro de la dernière
    commande de la session précédente, chargée depuis ~/.bash_history). La première invite sert
    donc de référence et n'est jamais enregistrée.
    """

    def __init__(self) -> None:
        self._last: int | None = None

    def accept(self, rec: CommandRecord) -> bool:
        if self._last is None:
            self._last = rec.hist_no
            return False
        if rec.hist_no == self._last or not rec.command:
            return False
        self._last = rec.hist_no
        return True
