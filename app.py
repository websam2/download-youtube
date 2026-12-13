from datetime import datetime, timezone
from flask import Flask, render_template, request, jsonify, send_from_directory
from downloader import download_playlist, SUPPORTED_FORMATS
import json
import logging
import os
import subprocess
import sys
import threading

BASE_DIR = getattr(sys, '_MEIPASS', os.path.dirname(os.path.abspath(__file__)))


def _resolve_download_folder():
    """Return a writable directory for saved media and history."""
    custom_dir = os.environ.get('YMS_DOWNLOAD_DIR')
    if custom_dir:
        return os.path.abspath(custom_dir)
    if getattr(sys, 'frozen', False):
        return os.path.join(os.path.expanduser('~'), 'Downloads', 'YouTube Media Studio')
    return os.path.join(os.path.dirname(os.path.abspath(__file__)), 'downloads')


def _resolve_app_data_dir():
    """Return a writable directory for internal app configuration (e.g., cookies.txt)."""
    if getattr(sys, 'frozen', False):
        base = os.environ.get('LOCALAPPDATA') or os.path.expanduser('~')
        return os.path.join(base, 'YouTube Media Studio')
    return DOWNLOAD_FOLDER


def _cookies_path():
    custom = os.environ.get('YMS_COOKIES_FILE')
    if custom:
        return os.path.abspath(custom)
    return os.path.join(_resolve_app_data_dir(), 'cookies.txt')


app = Flask(
    __name__,
    template_folder=os.path.join(BASE_DIR, 'templates'),
    static_folder=os.path.join(BASE_DIR, 'static'),
)
logging.basicConfig(level=logging.INFO)

DOWNLOAD_FOLDER = _resolve_download_folder()
ALLOWED_EXTENSIONS = tuple(f'.{fmt}' for fmt in SUPPORTED_FORMATS)

_state_lock = threading.Lock()
_history_lock = threading.Lock()
_active_downloads = 0
_last_error = None
_progress = None

# Garante que o diretório de downloads exista
if not os.path.exists(DOWNLOAD_FOLDER):
    os.makedirs(DOWNLOAD_FOLDER)


def _history_path():
    return os.path.join(DOWNLOAD_FOLDER, 'history.json')


def _load_history():
    path = _history_path()
    if not os.path.exists(path):
        return []
    try:
        with open(path, 'r', encoding='utf-8') as f:
            data = json.load(f)
            return data if isinstance(data, list) else []
    except Exception as e:
        logging.warning(f"Erro ao ler histórico: {e}")
        return []


def _save_history(entries):
    os.makedirs(DOWNLOAD_FOLDER, exist_ok=True)
    with open(_history_path(), 'w', encoding='utf-8') as f:
        json.dump(entries, f, ensure_ascii=False, indent=2)


def _record_history_item(item):
    """Insert or update a downloaded item in history.json."""
    filename = item['filename']
    filepath = os.path.join(DOWNLOAD_FOLDER, filename)
    size_bytes = os.path.getsize(filepath) if os.path.exists(filepath) else 0
    entry = {
        'filename': filename,
        'title': item.get('title') or os.path.splitext(filename)[0],
        'format': item.get('format') or os.path.splitext(filename)[1].lstrip('.').lower(),
        'size_bytes': size_bytes,
        'duration': item.get('duration'),
        'source_url': item.get('source_url'),
        'downloaded_at': datetime.now(timezone.utc).isoformat(),
    }
    with _history_lock:
        history = [h for h in _load_history() if h.get('filename') != filename]
        history.insert(0, entry)
        _save_history(history)


def _get_merged_history():
    """Return history items synced with files currently present in DOWNLOAD_FOLDER."""
    if not os.path.exists(DOWNLOAD_FOLDER):
        return []

    disk_files = {
        name: os.path.join(DOWNLOAD_FOLDER, name)
        for name in os.listdir(DOWNLOAD_FOLDER)
        if name.lower().endswith(ALLOWED_EXTENSIONS)
        and os.path.isfile(os.path.join(DOWNLOAD_FOLDER, name))
    }

    with _history_lock:
        saved = _load_history()

    items = []
    seen = set()
    for entry in saved:
        fname = entry.get('filename')
        if fname not in disk_files:
            continue
        seen.add(fname)
        filepath = disk_files[fname]
        items.append({
            'filename': fname,
            'title': entry.get('title') or os.path.splitext(fname)[0],
            'format': (entry.get('format') or os.path.splitext(fname)[1].lstrip('.')).lower(),
            'size_bytes': os.path.getsize(filepath),
            'duration': entry.get('duration'),
            'source_url': entry.get('source_url'),
            'downloaded_at': entry.get('downloaded_at') or datetime.fromtimestamp(
                os.path.getmtime(filepath), tz=timezone.utc
            ).isoformat(),
        })

    # Inclui arquivos que já existiam na pasta sem registro prévio em history.json
    extra_items = []
    for fname, filepath in disk_files.items():
        if fname in seen:
            continue
        extra_items.append({
            'filename': fname,
            'title': os.path.splitext(fname)[0],
            'format': os.path.splitext(fname)[1].lstrip('.').lower(),
            'size_bytes': os.path.getsize(filepath),
            'duration': None,
            'source_url': None,
            'downloaded_at': datetime.fromtimestamp(
                os.path.getmtime(filepath), tz=timezone.utc
            ).isoformat(),
        })

    extra_items.sort(key=lambda x: x['downloaded_at'], reverse=True)
    return items + extra_items


def _run_download(url, file_format, use_cookies=True):
    """Execute download in background and track active job state."""
    global _active_downloads, _last_error, _progress

    def _on_progress(info):
        global _progress
        with _state_lock:
            _progress = info

    cookies_file = _cookies_path()
    cookie_arg = cookies_file if (use_cookies and os.path.exists(cookies_file)) else None

    try:
        download_playlist(
            url,
            file_format,
            on_item_downloaded=_record_history_item,
            on_progress=_on_progress,
            download_dir=DOWNLOAD_FOLDER,
            cookiefile=cookie_arg,
        )
    except Exception as e:
        with _state_lock:
            _last_error = str(e)
    finally:
        with _state_lock:
            _active_downloads = max(0, _active_downloads - 1)
            if _active_downloads == 0:
                _progress = None


@app.route('/')
def index():
    return render_template('index.html')


@app.route('/download', methods=['POST'])
def start_download():
    global _active_downloads, _last_error, _progress
    payload = request.get_json(silent=True) or {}
    url = (payload.get('url') or '').strip()
    file_format = (payload.get('format') or 'mp4').lower()
    use_cookies = payload.get('use_cookies', True)

    if not url:
        return jsonify({"error": "URL não informada."}), 400
    if file_format not in SUPPORTED_FORMATS:
        return jsonify({"error": f"Formato inválido: {file_format}. Use 'mp4' ou 'mp3'."}), 400

    try:
        with _state_lock:
            _active_downloads += 1
            _last_error = None
            _progress = {'status': 'starting', 'title': 'Obtendo informações...', 'index': 0, 'total': 1, 'percent': 0}
        threading.Thread(
            target=_run_download,
            args=(url, file_format, bool(use_cookies)),
            daemon=True,
        ).start()
        return jsonify({"message": f"Download em {file_format.upper()} iniciado"}), 202
    except Exception as e:
        with _state_lock:
            _active_downloads = max(0, _active_downloads - 1)
            _progress = None
        logging.error(f"Erro ao iniciar o download: {str(e)}")
        return jsonify({"error": str(e)}), 400


# Endpoint para listar histórico e arquivos baixados
@app.route('/list-downloads', methods=['GET'])
def list_downloads():
    try:
        videos = _get_merged_history()
        with _state_lock:
            downloading = _active_downloads > 0
            last_error = _last_error
            progress = _progress
        return jsonify({
            'videos': videos,
            'downloading': downloading,
            'last_error': last_error,
            'progress': progress,
            'download_dir': DOWNLOAD_FOLDER,
            'cookies_configured': os.path.exists(_cookies_path()),
        })
    except Exception as e:
        logging.error(f"Erro ao listar os arquivos: {str(e)}")
        return jsonify({'error': str(e)}), 500


@app.route('/cookies', methods=['POST'])
def save_cookies():
    content = None
    if 'file' in request.files:
        uploaded = request.files['file']
        raw = uploaded.read(5 * 1024 * 1024 + 1)
        if len(raw) > 5 * 1024 * 1024:
            return jsonify({'error': 'Arquivo cookies.txt muito grande (máx. 5 MB).'}), 400
        try:
            content = raw.decode('utf-8')
        except UnicodeDecodeError:
            return jsonify({'error': 'O arquivo cookies.txt deve estar em texto UTF-8.'}), 400
    else:
        payload = request.get_json(silent=True) or {}
        content = payload.get('content')

    if not content or not content.strip():
        return jsonify({'error': 'Nenhum conteúdo de cookies enviado.'}), 400

    cookies_file = _cookies_path()
    os.makedirs(os.path.dirname(cookies_file), exist_ok=True)
    with open(cookies_file, 'w', encoding='utf-8', newline='\n') as f:
        f.write(content)
    return jsonify({'configured': True, 'message': 'cookies.txt salvo com sucesso.'})


@app.route('/cookies', methods=['DELETE'])
def delete_cookies():
    cookies_file = _cookies_path()
    if os.path.exists(cookies_file):
        os.remove(cookies_file)
    return jsonify({'configured': False, 'message': 'cookies.txt removido.'})


@app.route('/open-downloads-folder', methods=['POST'])
def open_downloads_folder():
    try:
        os.makedirs(DOWNLOAD_FOLDER, exist_ok=True)
        if hasattr(os, 'startfile'):
            os.startfile(DOWNLOAD_FOLDER)
        elif sys.platform == 'darwin':
            subprocess.Popen(['open', DOWNLOAD_FOLDER])
        else:
            subprocess.Popen(['xdg-open', DOWNLOAD_FOLDER])
        return jsonify({'message': 'Pasta aberta.'})
    except Exception as e:
        logging.error(f"Erro ao abrir pasta de downloads: {str(e)}")
        return jsonify({'error': str(e)}), 500


# Endpoint para reproduzir inline (stream) ou baixar arquivo como anexo (?download=1)
@app.route('/downloads/<path:filename>', methods=['GET'])
def download_file(filename):
    if os.path.basename(filename) != filename:
        return jsonify({'error': 'Nome de arquivo inválido.'}), 400
    as_attachment = request.args.get('download') == '1'
    try:
        return send_from_directory(
            DOWNLOAD_FOLDER,
            filename,
            as_attachment=as_attachment,
            conditional=True,
        )
    except Exception as e:
        logging.error(f"Erro ao enviar arquivo: {str(e)}")
        return jsonify({'error': str(e)}), 404


# Endpoint para remover arquivo do disco e do histórico
@app.route('/downloads/<path:filename>', methods=['DELETE'])
def delete_file(filename):
    if os.path.basename(filename) != filename:
        return jsonify({'error': 'Nome de arquivo inválido.'}), 400

    base_dir = os.path.abspath(DOWNLOAD_FOLDER)
    target_path = os.path.abspath(os.path.join(base_dir, filename))
    if os.path.dirname(target_path) != base_dir:
        return jsonify({'error': 'Caminho inválido.'}), 400

    try:
        if os.path.exists(target_path):
            os.remove(target_path)
        with _history_lock:
            history = [h for h in _load_history() if h.get('filename') != filename]
            _save_history(history)
        return jsonify({'message': 'Arquivo removido do histórico.'})
    except Exception as e:
        logging.error(f"Erro ao remover arquivo: {str(e)}")
        return jsonify({'error': str(e)}), 500


if __name__ == '__main__':
    app.run(debug=True)
