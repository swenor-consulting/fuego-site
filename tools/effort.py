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

# The timing-only release retained the previous grading version in the manifest.
V12_REVISION = "8c14c41285c1558466fdf0a5c516d3205dde5da1"
V12_HARNESS_SHA256 = "853cd2ca102739b1bfe8b06b329e8ae2e7c058737f2c0b72d35bfbc890cc63b8"
V12_DIGESTS = {
    "none": "9cef634b07790ac12a8881b62a735bc65f0c1585a7d1aeb4e10bf4d4503621b2",
    "low": "d587d912768864f706c37747a9834af2be73e6ad6796fe056e4c7e163ebf1742",
    "medium": "39c0f2934c32b7e6db27120431d130556f6cc81006b7f5739eabf780ebe0f175",
    "high": "b5466fc3d23405f357d17d01456138bcf9346e1d2c7ed84db72b01d7794a2c6d",
    "xhigh": "669d42cd3324682bc06e1d3fbb4caf5f518db7273d0af0b384f6a95cbdb59cb0",
    "max": "7181e27f90ffc4919613bc55795d7cd3125cd47d8842efa178b03d7c9afd28e1",
    "adaptive": "76b9b2f356b33b938835bf3f6cb1f8f4f9ac0b2168a604ae6629f0d306a28a1e",
    "enabled": "e3f9e2309dee5d026affff5598c6b7c0e34280b8700a183885b766ee62f89b0d",
}

# These files retain the previous internal labels. Identify them by their published hashes.
V13_REVISION = "0ef163d5666370cacfc084015da2009d90b1023f"
V13_HARNESS_SHA256 = "1383d581445354935d229242f9fb8ae56235ebe1757507ce63428f007db44e2b"
V13_DIGESTS = {
    "none": "1d027bde2c3b16bf9587b2df9c4b8cc7c37d36cc0376d86940c8cd7d529f7846",
    "low": "94d12a8372d71de6ab9604ea347ead22f62ca0e6a56c349ca5d4374dd7c8e982",
    "medium": "8fcaeb9b09e0218b05d915167fa2e82a685105c231e81b5fdb4d160eb311718c",
    "high": "c530ae2b15cd5326c97b911b2331a858a7bdee832c07369533f72a9ba8d37b52",
    "xhigh": "4f1849742b7fe4eb54671d463c5f6f7b89e50ec7142b3315c933a97cfad6d154",
    "max": "b41276edccdfbc671383bf74a8a673b58f6d70ec5ae45f924de465a321924ff4",
    "adaptive": "dfa99f4ff82bf07a7fa0f9298e8247eeae85ef5194b64f856e71d363c594df91",
    "enabled": "e1be9795554cb440df07e0db5c687071c49aee672ade7341c926028bcca25148",
}

V14_REVISION = "a6e43607c8bb88984b58a025defd590bc32f32e8"
V14_HARNESS_SHA256 = "30276a0beb001e194ce1a8c27636e3edd2c7edf40938cfd1d772d271d43185be"
V14_DIGESTS = {
    "none": "1a31e5954d7c881b5e199c60938b4b38da2927032b797757e8341ab61d5dc3d8",
    "low": "e2f3d502e6a8004b819f823daa64cedefed3553203658764daa720a7decb8c65",
    "medium": "4feb5064bbbfdb02756803db67a5c2652f4021954694bfc569632bc161532af1",
    "high": "da0a7cf968f16dd95be795940f4f2cc955cd269a27c33ab9a9050886c9e6d368",
    "xhigh": "0bc0168e72048fa882b603e94379abcafbba82558978bdb6f4a3bb9a84de67a0",
    "max": "aa3d005f34f0e62a4fb632365b181dbaba9d5464e7b31cf408c0387b42ea281b",
    "adaptive": "155c9623c51a09b07240414e2a45f04857aabf44c433e6ab9fd948d5583cf8d9",
    "enabled": "5d94309d3da1f9a74c6c37e49b067556f0c3850ce7e66b50de74a546dfcdac4a",
}

V15_REVISION = "7b0c99a9649eda5a8c3ad87d1ed087e8293fdd10"
V15_HARNESS_SHA256 = "953a8e7458db5abd4b89420e39f6481a84d4e67d05db340c04486728801ccda8"
V15_DIGESTS = {
    "none": "fb5f9e202a1b786993ec1c7efe5acb4b2bf33ea5175d865122de8ddb405e8e82",
    "low": "0132936ff952773395ec96884e53382e42cbda22132f581ddacb8203efbb7387",
    "medium": "201b64724d3e2769eb31dee2daaf2d088c9e49669614ad21f39e4386b20f8a43",
    "high": "d631f1421676692df687e02f1a0d756074da9f6361273f4efa3d563651f15ae8",
    "xhigh": "20c26657da6b50df8e33ad1d141ecabb3c559a6da95d79b183bfafc537d44f88",
    "max": "6e2ec1ed1c40a9d5c5ee98a9225bf1b3cb64993b1c9d53d1e16717af82b89170",
    "adaptive": "04ba8b27cc13f6629f292882b337d555fea816035b75aea3d5bb2d44251dc833",
    "enabled": "550c13ef23bf0930337820447cd94ddce66a31fcac59ebb1e44842da138f8e51",
}

V16_REVISION = "6c05a0c09de68fe64f7efc38dee91a96c8a4f146"
V16_HARNESS_SHA256 = "c1d8815de9716cd3c9e4490a70b70c6391a7ebf3216129581ce84289287efb89"
V16_DIGESTS = {
    "none": "07bdb6ca49329d68eedbbf0d158c55301b8654ce741f6b3f64c421c794d84cfe",
    "low": "4285d544b5e6baee6fce75d4dac14f789a483a79a48727bec1185c3ca0345509",
    "medium": "1a54ad4942d6ee484b5fe3eb5be6717fcfa4f33d8ab062ee2c94b4ebff5c1fc1",
    "high": "d1d5644ede96c2822244859a73f61b5bf152400a39d45746a40b72c7dcf4e4cd",
    "xhigh": "30bdc60cb166d81032305e107a0bce7510373bdf0744564ba7adf00dbd77cfa8",
    "max": "78d151ecc52b98af3b5eb4a7e34f30d7d7e835590939cb69b83086ff9d7bcb93",
    "adaptive": "92c2404261bc0ca054d621da824ea3b1862ace718598a19dd8509f72053e3346",
    "enabled": "65ffdbee41dafea26854f9e1469e2d1d217dc10d983c02de125184ef5728cbb7",
}

PINS = {"1": DIGESTS, "1.1": V11_DIGESTS, "1.2": V12_DIGESTS, "1.3": V13_DIGESTS, "1.4": V14_DIGESTS,
        "1.5": V15_DIGESTS, "1.6": V16_DIGESTS}
TIMED = {"1.2", "1.3", "1.4", "1.5", "1.6"}
WITH_TELEMETRY = TIMED | {"1.1"}


def version(level, digest):
    for release, pins in PINS.items():
        if level in pins and pins[level] == digest:
            return release
    return None


def path(level, release="1"):
    if release not in PINS or level not in PINS[release]:
        raise ValueError("Unknown protocol or reasoning effort")
    suffix = "" if level == "none" else "_" + level
    prefix = "quality_v" + release.replace(".", "_")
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
    if release in TIMED:
        expected_version, label, harness = {
            "1.2": ("1.1", "quality_v1_2", V12_HARNESS_SHA256),
            "1.3": ("1.1", "quality_v1_2", V13_HARNESS_SHA256),
            "1.4": ("1.1", "quality_v1_4", V14_HARNESS_SHA256),
            "1.5": ("1.1", "quality_v1_5", V15_HARNESS_SHA256),
            "1.6": ("1.6", "quality_v1_6", V16_HARNESS_SHA256),
        }[release]
        if (protocol.get("version") != expected_version or protocol.get("protocol") != label or
                protocol.get("harness_sha256") != harness):
            raise ValueError("Unexpected timed FIRE grader or version")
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


# Muse requests Off in the prompt. Its channel parser still separates and
# counts unexpected reasoning. This tolerance applies only to FIRE answers.
MUSE_OFF_MAX_ANSWERS = 5


def usage(item, level, *, local_model=None):
    """Only publish complete numeric telemetry for the 240 FIRE questions."""
    check_level(item, level)
    data = item.get("reasoning_usage")
    fields = {"requests", "reported", "nonzero", "total_tokens", "max_tokens"}
    if (not isinstance(data, dict) or set(data) != fields or
            any(type(n) is not int or n < 0 for n in data.values()) or
            data["requests"] != 240 or data["reported"] != 240):
        raise ValueError("Need measured reasoning usage for all 240 FIRE questions")
    active, total, peak = data["nonzero"], data["total_tokens"], data["max_tokens"]
    if level == "none" and active:
        index = item.get("index_v1")
        if (local_model != "muse" or not isinstance(index, dict) or
                index.get("protocol_sha256") != V14_DIGESTS["none"] or active > MUSE_OFF_MAX_ANSWERS):
            raise ValueError(f"Unexpected reasoning with thinking Off in {active} of 240 FIRE answers")
    if (active > 240 or
            (active == 0 and (total or peak)) or
            (active and (not peak or not peak + active - 1 <= total <= peak * active))):
        raise ValueError("Inconsistent reasoning usage for " + level)
    return data
