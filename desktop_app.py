import os
import sys
import threading
import webview
from werkzeug.serving import make_server


def _ensure_stdio():
    """Prevent crashes in windowed PyInstaller builds where stdout/stderr are None."""
    if sys.stdout is None:
        sys.stdout = open(os.devnull, 'w', encoding='utf-8')
    if sys.stderr is None:
        sys.stderr = open(os.devnull, 'w', encoding='utf-8')


def main():
    _ensure_stdio()

    from app import app, DOWNLOAD_FOLDER

    os.makedirs(DOWNLOAD_FOLDER, exist_ok=True)
    server = make_server('127.0.0.1', 0, app, threaded=True)
    server_thread = threading.Thread(target=server.serve_forever, daemon=True)
    server_thread.start()

    url = f'http://127.0.0.1:{server.port}'
    webview.create_window(
        'YouTube Media Studio',
        url,
        width=1080,
        height=780,
        min_size=(760, 600),
    )

    try:
        webview.start()
    finally:
        server.shutdown()


if __name__ == '__main__':
    main()
