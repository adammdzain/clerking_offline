#!/usr/bin/env python3
"""Copy only the publishable site into dist/ (the directory to deploy).

Usage: python3 scripts/build_dist.py
Deploy the dist/ folder, not the repo root, so .git/, tools/, docs/ and
unnecessary_files/ are never published.
"""
import os
import shutil
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)
from site_manifest import asset_revisions, build_id_from, is_junk, public_files, stamp_sw, sw_asset_paths  # noqa: E402

DIST = os.path.join(ROOT, "dist")


def check_js_syntax():
    """A syntax error in one script silently disables everything it defines: refuse to build."""
    import glob
    import subprocess
    files = sorted(glob.glob(os.path.join(ROOT, "assets", "js", "*.js"))) + [os.path.join(ROOT, "sw.js")] + \
        sorted(glob.glob(os.path.join(ROOT, "functions", "**", "*.js"), recursive=True)) + sorted(glob.glob(os.path.join(ROOT, "lib", "*.js")))
    bad = [os.path.relpath(f, ROOT) for f in files if subprocess.run(["node", "--check", f], capture_output=True).returncode]
    if bad:
        sys.exit("JavaScript syntax error in: " + ", ".join(bad) + " (run node --check <file>)")


def main():
    check_js_syntax()
    if os.path.isdir(DIST):
        shutil.rmtree(DIST)
    os.makedirs(DIST)
    count = 0
    for rel in public_files(ROOT):
        dst = os.path.join(DIST, rel)
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        shutil.copy2(os.path.join(ROOT, rel), dst)
        count += 1

    # Stamp the service worker with a content hash per cached file, and publish
    # build_id.txt so a deploy can be checked against a branch.
    paths = sw_asset_paths(ROOT)
    revisions = asset_revisions(ROOT)
    missing = [rel for rel in paths if rel not in revisions]
    if missing:
        sys.exit("sw.js lists files that do not exist: " + ", ".join(missing))
    build_id = build_id_from(revisions, paths)
    sw_dst = os.path.join(DIST, "sw.js")
    with open(sw_dst, encoding="utf-8") as fh:
        stamped = stamp_sw(fh.read(), revisions, build_id)
    with open(sw_dst, "w", encoding="utf-8") as fh:
        fh.write(stamped)
    with open(os.path.join(DIST, "build_id.txt"), "w", encoding="utf-8") as fh:
        fh.write(build_id + "\n")

    zip_rel = build_helper_zip()
    print(f"dist/ built: {count} files (build id {build_id}) + {zip_rel}")


# The work-PC helper (pc-helper/) ships as a password-protected zip that ED Doc's
# "PC helper" page links to. ZipCrypto (zip -P), because Windows 7's own "Extract All"
# opens nothing stronger: it keeps casual downloaders out, it is not strong encryption.
# The password lives outside the repo; the zip is not precached by sw.js.
HELPER_DIR = os.path.join(ROOT, "pc-helper")
HELPER_ZIP = "downloads/eddoc-pc-helper.zip"
HELPER_PASSWORD_FILE = os.path.expanduser("~/.hermes/eddoc-helper-zip-password")


def build_helper_setup(names):
    """pc-helper/Setup.vbs with every helper file appended as plain-text comment lines
    ('#file <name>, then '|<line> per line, then '#end <count>). Setup.vbs unpacks them
    itself (see its Unpack). Plain text, not base64: readable, and antivirus is less wary."""
    import re
    with open(os.path.join(HELPER_DIR, "Setup.vbs"), "rb") as fh:
        head = fh.read().replace(b"\r\n", b"\n").replace(b"\n", b"\r\n")
    if any(ln.startswith((b"'|", b"'#file ", b"'#end ")) for ln in head.split(b"\r\n")):
        sys.exit("pc-helper/Setup.vbs: a line of its own starts like a stored-file line")
    with open(os.path.join(HELPER_DIR, "ehis-setup.ps1"), encoding="ascii") as fh:
        m = re.search(r"\$Files\s*=\s*@\(([^)]*)\)", fh.read())
    needed = set(re.findall(r'"([^"]+)"', m.group(1))) - {"Setup.vbs"} | {"ehis-order-sets.txt"}
    if needed - set(names):
        sys.exit("pc-helper: Setup needs files that are missing: " + ", ".join(sorted(needed - set(names))))
    parts, originals = [head], {}
    for n in names:
        if not re.fullmatch(r"[A-Za-z0-9._-]+", n) or ".." in n:
            sys.exit(f"pc-helper/{n}: file name must be plain letters, digits, . _ -")
        with open(os.path.join(HELPER_DIR, n), "rb") as fh:
            data = fh.read()
        try:
            data.decode("ascii")
        except UnicodeDecodeError:
            sys.exit(f"pc-helper/{n}: not plain ASCII, Setup.vbs cannot store it")
        if data and not data.endswith(b"\r\n") or b"\r" in data.replace(b"\r\n", b"") or b"\n" in data.replace(b"\r\n", b""):
            sys.exit(f"pc-helper/{n}: every line must end in CRLF (Windows line endings)")
        originals[n] = data
        parts.append(b"'#file " + n.encode() + b"\r\n")
        parts.extend(b"'|" + ln + b"\r\n" for ln in data[:-2].split(b"\r\n") if data)
    parts.append(b"'#end %d\r\n" % len(names))
    setup = b"".join(parts)
    # Unpack it the way Setup.vbs does and compare, byte for byte.
    got, cur = {}, None
    for ln in setup.split(b"\r\n"):
        if ln.startswith(b"'|"):
            got[cur] += ln[2:] + b"\r\n"
        elif ln.startswith(b"'#file "):
            cur = ln[7:].decode()
            got[cur] = b""
    if got != originals or setup.count(b"\r\n'#end ") != 1:
        sys.exit("pc-helper: Setup.vbs self-check failed (unpacked files differ)")
    return setup


def build_helper_zip():
    import re
    import subprocess
    with open(os.path.join(HELPER_DIR, "ehis-to-eddoc.ps1"), encoding="ascii") as fh:
        ps_ver = re.search(r"\$HelperVersion = '([^']+)'", fh.read()).group(1)
    with open(os.path.join(ROOT, "assets", "js", "20-pc-helper.js"), encoding="utf-8") as fh:
        js_ver = re.search(r"EHIS_HELPER_VERSION = '([^']+)'", fh.read()).group(1)
    if ps_ver != js_ver:
        sys.exit(f"helper version mismatch: ehis-to-eddoc.ps1 {ps_ver} vs 20-pc-helper.js {js_ver}")
    if not os.path.isfile(HELPER_PASSWORD_FILE):
        sys.exit("missing " + HELPER_PASSWORD_FILE + " (one line: the helper zip password)")
    with open(HELPER_PASSWORD_FILE, encoding="utf-8") as fh:
        password = fh.read().strip()
    names = sorted(n for n in os.listdir(HELPER_DIR) if os.path.isfile(os.path.join(HELPER_DIR, n)) and not is_junk(n)
                   and not n.endswith(".log") and "cred" not in n.lower() and n != "no-autologin.txt" and n != "Setup.vbs")
    setup = build_helper_setup(names)
    out = os.path.join(DIST, HELPER_ZIP)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    stage = os.path.join(DIST, "downloads", "_helper")
    os.makedirs(stage, exist_ok=True)
    with open(os.path.join(stage, "Setup.vbs"), "wb") as fh:
        fh.write(setup)
    # The zip holds ONE file, Setup.vbs, with every helper file inside it (opened straight from
    # the zip, no extracting). -j: flat zip, -X: no Mac extra attributes, -D: no directory entries
    subprocess.run(["zip", "-q", "-j", "-X", "-D", "-P", password, out, os.path.join(stage, "Setup.vbs")], check=True)
    shutil.rmtree(stage)
    # the installed helper's order picker reads this to offer an update
    with open(os.path.join(DIST, "downloads", "pc-helper-version.txt"), "w", encoding="ascii") as fh:
        fh.write(ps_ver + "\n")
    # SSH setup for a new work PC (install.bat fetches the 33 MB Bitvise installer itself: Pages caps files at 25 MiB)
    ssh_dir = os.path.join(ROOT, "bitvise-setup")
    ssh_out = os.path.join(DIST, "downloads", "eddoc-pc-ssh-setup.zip")
    subprocess.run(["zip", "-q", "-j", "-X", "-D", "-P", password, ssh_out] + [os.path.join(ssh_dir, n) for n in ("install.bat", "bss-settings.wst")], check=True)
    return f"{HELPER_ZIP} (Setup.vbs holding {len(names)} files, helper {ps_ver}) + downloads/eddoc-pc-ssh-setup.zip"


if __name__ == "__main__":
    main()
