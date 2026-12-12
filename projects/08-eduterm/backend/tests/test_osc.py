import base64

import pytest

from eduterm.osc import CommandDeduplicator, CommandRecord, OscCommandExtractor, parse_payload
from eduterm.runtime.fake import osc


def test_extracts_and_strips_sequence():
    ex = OscCommandExtractor()
    data = b"hello\r\n" + osc(3, 1, "/home/student/tp", "ls -la") + b"student@tp:~$ "
    out, recs = ex.feed(data)
    assert out == b"hello\r\nstudent@tp:~$ "
    assert recs == [CommandRecord(3, 1, "/home/student/tp", "ls -la")]


@pytest.mark.parametrize("cut", range(1, 60))
def test_sequence_split_across_chunks(cut):
    data = b"ab" + osc(7, 0, "/tmp", "grep -r 'é' .") + b"cd"
    ex = OscCommandExtractor()
    out1, r1 = ex.feed(data[:cut])
    out2, r2 = ex.feed(data[cut:])
    assert out1 + out2 == b"abcd"
    assert r1 + r2 == [CommandRecord(7, 0, "/tmp", "grep -r 'é' .")]


def test_st_terminator_and_multiple_sequences():
    b = base64.b64encode
    seq_st = b"\x1b]6973;1;0;" + b(b"/") + b";" + b(b"pwd") + b"\x1b\\"
    ex = OscCommandExtractor()
    out, recs = ex.feed(b"x" + seq_st + b"y" + osc(2, 2, "/", "false") + b"z")
    assert out == b"xyz"
    assert [r.command for r in recs] == ["pwd", "false"]


def test_other_escape_sequences_untouched():
    ex = OscCommandExtractor()
    payload = b"\x1b]0;title\x07\x1b[1;32mgreen\x1b[0m\x1b]697"
    out, recs = ex.feed(payload)
    # « \x1b]697 » pourrait être le début de notre préfixe : retenu jusqu'au paquet suivant.
    assert out == b"\x1b]0;title\x07\x1b[1;32mgreen\x1b[0m"
    out2, _ = ex.feed(b"0 ok")
    assert out2 == b"\x1b]6970 ok"
    assert recs == []


def test_malformed_payload_is_dropped_but_stripped():
    ex = OscCommandExtractor()
    out, recs = ex.feed(b"a\x1b]6973;not;valid\x07b")
    assert out == b"ab" and recs == []
    assert parse_payload(b"1;0;!!!;???") is None


def test_unterminated_oversized_sequence_is_released():
    ex = OscCommandExtractor()
    out, recs = ex.feed(b"\x1b]6973;" + b"A" * 20000)
    assert out.startswith(b"\x1b]6973;") and recs == []


def test_deduplicator_baseline_and_repeats():
    d = CommandDeduplicator()
    r = lambda n, c="ls": CommandRecord(n, 0, "/", c)  # noqa: E731
    assert d.accept(r(10)) is False  # première invite = référence
    assert d.accept(r(10)) is False  # ligne vide : même numéro
    assert d.accept(r(11)) is True
    assert d.accept(r(11)) is False
    assert d.accept(r(12, "")) is False
    assert d.accept(r(13, "cat x")) is True
