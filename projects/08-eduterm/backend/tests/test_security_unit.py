import json
import time

import jwt

from eduterm.config import Settings
from eduterm.deps import origin_allowed
from eduterm.models import Role
from eduterm.recorder import AsciicastRecorder
from eduterm.security import (
    LoginRateLimiter,
    create_access_token,
    decode_access_token,
    generate_password,
    hash_password,
    verify_password,
)

SECRET = "s" * 40


def test_password_hash_roundtrip():
    h = hash_password("un-mot-de-passe")
    assert h.startswith("$argon2id$")
    assert verify_password("un-mot-de-passe", h)
    assert not verify_password("autre", h)
    assert not verify_password("x", None)  # utilisateur inconnu : temps constant, refus


def test_generated_password_alphabet():
    pw = generate_password(30)
    assert len(pw) == 30 and not set(pw) & set("0O1lI")


def test_token_roundtrip_and_tampering():
    tok = create_access_token(5, Role.teacher, 2, SECRET, "HS256", 10)
    data = decode_access_token(tok, SECRET, "HS256")
    assert data is not None and (data.user_id, data.role, data.version) == (5, Role.teacher, 2)
    assert decode_access_token(tok, "y" * 40, "HS256") is None
    assert decode_access_token(tok + "x", SECRET, "HS256") is None


def test_expired_and_alg_none_rejected():
    expired = jwt.encode(
        {"sub": "1", "role": "admin", "ver": 0, "exp": int(time.time()) - 5}, SECRET, "HS256"
    )
    assert decode_access_token(expired, SECRET, "HS256") is None
    unsigned = jwt.encode({"sub": "1", "role": "admin", "ver": 0, "exp": 2**31}, None, "none")
    assert decode_access_token(unsigned, SECRET, "HS256") is None


def test_rate_limiter_window():
    rl = LoginRateLimiter(max_attempts=2, window_seconds=60)
    assert not rl.is_blocked("k")
    rl.record_failure("k")
    rl.record_failure("k")
    assert rl.is_blocked("k")
    rl.reset("k")
    assert not rl.is_blocked("k")


def test_origin_check():
    s = Settings(secret_key="z" * 40)
    assert origin_allowed("https://tp.efrei.fr", "tp.efrei.fr", s)
    assert not origin_allowed("https://evil.example", "tp.efrei.fr", s)
    assert not origin_allowed(None, "tp.efrei.fr", s)
    s2 = Settings(secret_key="z" * 40, allowed_origins="https://a.fr, https://b.fr/")
    assert s2.allowed_origins == ["https://a.fr", "https://b.fr"]
    assert origin_allowed("https://b.fr", "whatever", s2)
    assert not origin_allowed("https://c.fr", "c.fr", s2)


def test_asciicast_recorder(tmp_path):
    p = tmp_path / "s.cast"
    r = AsciicastRecorder(p, 80, 24, "t", record_input=True)
    r.output("é".encode()[:1])  # caractère UTF-8 coupé en deux
    r.output("é".encode()[1:] + b"\r\n")
    r.input(b"ls\r")
    r.resize(100, 30)
    r.close()
    lines = [json.loads(line) for line in p.read_text().splitlines()]
    assert lines[0]["version"] == 2 and lines[0]["width"] == 80
    events = [(e[1], e[2]) for e in lines[1:]]
    assert events == [("o", "é\r\n"), ("i", "ls\r"), ("r", "100x30")]
