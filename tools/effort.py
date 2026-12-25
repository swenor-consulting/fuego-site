"""Reviewed FIRE manifests and the telemetry shared by Spark and subscription runs."""
import hashlib
import json

MANIFEST_REVISION = "dbf67071b08826c7d4eafbd7afe963b97714c6c6"
DIGESTS = {
    "none": "4348240469357cc5c931d14f881af06a4b3e6640c7cce7c7f09063c836c34ff0",
    "low": "832e1c036f529cf72399af2bbd3e433642a21063c9df4dc7f564f27ec2cb5a81",
    "medium": "26b32742a16aa0431868d315b05b802cbc42e9a72a96f3860b59afb2ae13d40c",
    "high": "6165754852a7e36f5569692630abaf32f2a6bbb91f86612b768c9d44efb1c411",
    "xhigh": "f674ea3da9d7f331b8d88a72699de0dbafc81e0f7903a7c837130b15ef791062",
    "max": "16c854a5156731046d78740124ccfdc1e7a9d06c68dfd69b93712392e2932709",
    "adaptive": "6b69ab3e20ab155fd5053ecfb0bcb14f78f575ddf56a667f514a9aa2aaa647c3",
    "enabled": "07789885967568fa74b31e90c777a787d74beb9a1b7fd27df6d1635671eba8f5",
}

V11_REVISION = "cc46a55d75d09b50f8d301fb275dc1820fe7e8f7"
V11_HARNESS_SHA256 = "89940ae077025d3660f15368bf63d6e31d3cece357743137999ca330781dd4a2"
V11_DIGESTS = {
    "none": "cc9888bae8656d05a7fb06edb7f6562ee1ac6b213b2cb4d4cf789545545e11fc",
    "low": "c87ab1a1fad4df724c3a9a88da9c87b182055f09c97ea4b45efd940dfc8ada69",
    "medium": "21516cd253403e024f64ad474582c7e5aba69e28a1771297fb3121da83496c3f",
    "high": "688869dc1ebaa46374b500913aa14d8cfa26f69af5413cf9c2e17ef63f283029",
    "xhigh": "b12b36916b86a2414f5819432f68435856970b4e2446de43782e7006a924f19c",
    "max": "4c39313afbfdae1ed99f9488c4d36cf47b8c8f6648fd5ed9d042940eadeff3b1",
    "adaptive": "0007ee68629a307c3a4beb592c01ca4ffb7ae9359a6c3212512f3a9538ad30d8",
    "enabled": "1222d5061d9c02801ded5e1353e46c9ecd7e1d942a8a9a8a3728bdd51a5dd999",
}


def version(level, digest):
    if level in DIGESTS and digest == DIGESTS[level]:
        return "1"
    if level in V11_DIGESTS and digest == V11_DIGESTS[level]:
        return "1.1"
    return None


def path(level, release="1"):
    if level not in DIGESTS:
        raise ValueError("Unknown reasoning effort")
    suffix = "" if level == "none" else "_" + level
    prefix = {"1": "quality_v1", "1.1": "quality_v1_1"}[release]
    return f"bench/results/{prefix}_protocol{suffix}.json"


def manifest(read, revision, level, digest):
    release = version(level, digest)
    if not release:
        raise ValueError("Incorrect quality protocol checksum for " + level)
    raw = read(path(level, release), revision)
    if hashlib.sha256(raw).hexdigest() != digest:
        raise ValueError("Incorrect quality protocol checksum for " + level)
    protocol = json.loads(raw)
    if protocol["decoding"]["reasoning_effort"] != level:
        raise ValueError("Incorrect protocol reasoning effort")
    if release == "1.1" and (protocol.get("version") != release or
                             protocol.get("harness_sha256") != V11_HARNESS_SHA256):
        raise ValueError("Unexpected FIRE v1.1 grader or version")
    return protocol


def check_level(item, level, *, required=True):
    if level not in DIGESTS or item.get("reasoning_effort", None if required else level) != level:
        raise ValueError("Mismatched or missing reasoning effort")


def trial(item, level, *, required=True):
    check_level(item, level, required=False)
    if not required and "reasoning_tokens" not in item:
        return
    tokens = item.get("reasoning_tokens")
    if type(tokens) is not int or tokens < 0 or (level == "none" and tokens):
        raise ValueError("Invalid or missing measured reasoning tokens for " + level)


def usage(item, level):
    """Only publish complete numeric telemetry for the 240 FIRE questions."""
    check_level(item, level)
    data = item.get("reasoning_usage")
    fields = {"requests", "reported", "nonzero", "total_tokens", "max_tokens"}
    if (not isinstance(data, dict) or set(data) != fields or
            any(type(n) is not int or n < 0 for n in data.values()) or
            data["requests"] != 240 or data["reported"] != 240):
        raise ValueError("Need measured reasoning usage for all 240 FIRE questions")
    active, total, peak = data["nonzero"], data["total_tokens"], data["max_tokens"]
    if (active > 240 or (level == "none" and active) or
            (active == 0 and (total or peak)) or
            (active and (not peak or not peak + active - 1 <= total <= peak * active))):
        raise ValueError("Inconsistent reasoning usage for " + level)
    return data
