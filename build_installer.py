import os
import shutil
import subprocess
import sys
import pefile

PROJECT_ROOT = os.path.dirname(os.path.abspath(__file__))
DIST_APP_DIR = os.path.join(PROJECT_ROOT, 'dist', 'YouTubeMediaStudio')
BIN_DEST_DIR = os.path.join(DIST_APP_DIR, 'bin')


def find_ffmpeg_dir():
    ffmpeg = shutil.which('ffmpeg')
    if ffmpeg:
        return os.path.dirname(ffmpeg)
    conda_bin = os.path.join(sys.base_prefix, 'Library', 'bin')
    if os.path.exists(os.path.join(conda_bin, 'ffmpeg.exe')):
        return conda_bin
    raise FileNotFoundError('ffmpeg.exe não encontrado para empacotamento.')


def find_node_exe():
    node = shutil.which('node')
    if node:
        return node
    conda_node = os.path.join(sys.base_prefix, 'node.exe')
    if os.path.exists(conda_node):
        return conda_node
    raise FileNotFoundError('node.exe não encontrado para empacotamento.')


def collect_local_dlls(exe_path, search_dir):
    found = set()
    queue = [exe_path]
    seen = set()
    while queue:
        cur = queue.pop()
        if cur in seen:
            continue
        seen.add(cur)
        pe = pefile.PE(cur, fast_load=True)
        pe.parse_data_directories(directories=[pefile.DIRECTORY_ENTRY['IMAGE_DIRECTORY_ENTRY_IMPORT']])
        if not hasattr(pe, 'DIRECTORY_ENTRY_IMPORT'):
            continue
        for entry in pe.DIRECTORY_ENTRY_IMPORT:
            dll = entry.dll.decode()
            if dll.lower().startswith('api-ms-win-'):
                continue
            cand = os.path.join(search_dir, dll)
            if os.path.exists(cand) and cand not in found:
                found.add(cand)
                queue.append(cand)
    return sorted(found)


def bundle_external_binaries():
    os.makedirs(BIN_DEST_DIR, exist_ok=True)
    ffmpeg_dir = find_ffmpeg_dir()
    ffmpeg_exe = os.path.join(ffmpeg_dir, 'ffmpeg.exe')
    ffprobe_exe = os.path.join(ffmpeg_dir, 'ffprobe.exe')
    node_exe = find_node_exe()

    files_to_copy = {ffmpeg_exe, node_exe}
    if os.path.exists(ffprobe_exe):
        files_to_copy.add(ffprobe_exe)

    for exe in (ffmpeg_exe, ffprobe_exe):
        if os.path.exists(exe):
            files_to_copy.update(collect_local_dlls(exe, ffmpeg_dir))

    for src in sorted(files_to_copy):
        shutil.copy2(src, os.path.join(BIN_DEST_DIR, os.path.basename(src)))

    print(f'Copiados {len(files_to_copy)} binários/DLLs para {BIN_DEST_DIR}')


def run_pyinstaller():
    for folder in ('build', os.path.join('dist', 'YouTubeMediaStudio')):
        path = os.path.join(PROJECT_ROOT, folder)
        if os.path.exists(path):
            shutil.rmtree(path)

    env = os.environ.copy()
    conda_lib_bin = os.path.join(sys.base_prefix, 'Library', 'bin')
    if os.path.isdir(conda_lib_bin):
        env['PATH'] = conda_lib_bin + os.pathsep + env.get('PATH', '')

    cmd = [
        sys.executable, '-m', 'PyInstaller',
        '--noconfirm',
        '--onedir',
        '--windowed',
        '--name', 'YouTubeMediaStudio',
        '--icon', os.path.join(PROJECT_ROOT, 'assets', 'app_icon.ico'),
        '--add-data', f"{os.path.join(PROJECT_ROOT, 'templates')};templates",
        '--add-data', f"{os.path.join(PROJECT_ROOT, 'static')};static",
        '--collect-data', 'yt_dlp_ejs',
        '--hidden-import', 'yt_dlp_ejs',
        os.path.join(PROJECT_ROOT, 'desktop_app.py'),
    ]
    subprocess.run(cmd, check=True, cwd=PROJECT_ROOT, env=env)


def find_iscc():
    candidates = [
        shutil.which('iscc'),
        os.path.join(os.environ.get('LOCALAPPDATA', ''), 'Programs', 'Inno Setup 6', 'ISCC.exe'),
        r'C:\Program Files (x86)\Inno Setup 6\ISCC.exe',
        r'C:\Program Files\Inno Setup 6\ISCC.exe',
    ]
    for cand in candidates:
        if cand and os.path.exists(cand):
            return cand
    raise FileNotFoundError('ISCC.exe (Inno Setup 6) não encontrado.')


def build_setup_installer():
    iscc = find_iscc()
    output_dir = os.path.join(PROJECT_ROOT, 'dist', 'installer')
    os.makedirs(output_dir, exist_ok=True)
    temp_out = os.path.join(os.environ.get('TEMP', output_dir), 'yms_installer_build')
    if os.path.exists(temp_out):
        shutil.rmtree(temp_out)
    os.makedirs(temp_out, exist_ok=True)

    subprocess.run(
        [iscc, f'/O{temp_out}', os.path.join(PROJECT_ROOT, 'installer.iss')],
        check=True,
        cwd=PROJECT_ROOT,
    )
    built_exe = os.path.join(temp_out, 'YouTubeMediaStudio-Setup.exe')
    dest_exe = os.path.join(output_dir, 'YouTubeMediaStudio-Setup.exe')
    shutil.copy2(built_exe, dest_exe)
    shutil.rmtree(temp_out, ignore_errors=True)


def main():
    run_pyinstaller()
    bundle_external_binaries()
    if '--skip-installer' not in sys.argv:
        build_setup_installer()


if __name__ == '__main__':
    main()
