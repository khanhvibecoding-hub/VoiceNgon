# PyInstaller onedir specification for VoiceNgon's Whisper sidecar.

from pathlib import Path

from PyInstaller.utils.hooks import collect_all, copy_metadata


# PyInstaller executes spec files in a managed context where __file__ is not
# guaranteed; SPECPATH is the documented path to the spec file.
SPEC_DIR = Path(SPECPATH).resolve()
SOURCE = SPEC_DIR / "whisper_transcribe.py"


def collect_package(package_name: str):
    package_datas, package_binaries, package_hiddenimports = collect_all(package_name)
    try:
        package_datas += copy_metadata(package_name)
    except Exception:
        # Some package distributions use a normalized name different from the
        # import name. Their code/data are still collected above.
        pass
    return package_datas, package_binaries, package_hiddenimports


datas = []
binaries = []
hiddenimports = []
for package_name in ("faster_whisper", "ctranslate2", "tokenizers", "numpy", "av"):
    package_datas, package_binaries, package_hiddenimports = collect_package(package_name)
    datas.extend(package_datas)
    binaries.extend(package_binaries)
    hiddenimports.extend(package_hiddenimports)

hiddenimports.extend(["numpy._core._exceptions"])

a = Analysis(
    [str(SOURCE)],
    pathex=[str(SPEC_DIR)],
    binaries=binaries,
    datas=datas,
    hiddenimports=sorted(set(hiddenimports)),
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[],
    noarchive=False,
)
pyz = PYZ(a.pure)
exe = EXE(
    pyz,
    a.scripts,
    exclude_binaries=True,
    name="whisper-transcribe",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=True,
    console=True,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
    contents_directory="_internal",
)
coll = COLLECT(
    exe,
    a.binaries,
    a.zipfiles,
    a.datas,
    strip=False,
    upx=True,
    upx_exclude=[],
    name="whisper-transcribe",
)
