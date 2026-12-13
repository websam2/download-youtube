from datetime import datetime, timezone
from flask import Flask, render_template, request, jsonify, send_from_directory
from downloader import (
    download_playlist,
    DownloadCancelledError,
    SUPPORTED_FORMATS,
    SUPPORTED_MP3_QUALITIES,
    SUPPORTED_MP4_QUALITIES,
)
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
_last_cancelled = False
_progress = None
_cancel_event = threading.Event()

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


def _run_download(url, file_format, quality, cancel_event):
    """Execute download in background and track active job state."""
    global _active_downloads, _last_error, _last_cancelled, _progress

    def _on_progress(info):
        global _progress
        with _state_lock:
            _progress = info

    try:
        download_playlist(
            url,
            file_format,
            on_item_downloaded=_record_history_item,
            on_progress=_on_progress,
            download_dir=DOWNLOAD_FOLDER,
            quality=quality,
            cancel_event=cancel_event,
        )
    except DownloadCancelledError:
        with _state_lock:
            _last_cancelled = True
            _last_error = None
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
    global _active_downloads, _last_error, _last_cancelled, _progress, _cancel_event
    payload = request.get_json(silent=True) or {}
    url = (payload.get('url') or '').strip()
    file_format = (payload.get('format') or 'mp4').lower()
    quality = str(payload.get('quality') or ('192' if file_format == 'mp3' else 'best')).lower()

    if not url:
        return jsonify({"error": "URL não informada."}), 400
    if file_format not in SUPPORTED_FORMATS:
        return jsonify({"error": f"Formato inválido: {file_format}. Use 'mp4' ou 'mp3'."}), 400

    valid_qualities = SUPPORTED_MP3_QUALITIES if file_format == 'mp3' else SUPPORTED_MP4_QUALITIES
    if quality not in valid_qualities:
        quality = '192' if file_format == 'mp3' else 'best'

    try:
        with _state_lock:
            _active_downloads += 1
            _last_error = None
            _last_cancelled = False
            _cancel_event = threading.Event()
            job_cancel_event = _cancel_event
            _progress = {'status': 'starting', 'title': 'Obtendo informações...', 'index': 0, 'total': 1, 'percent': 0}
        threading.Thread(
            target=_run_download,
            args=(url, file_format, quality, job_cancel_event),
            daemon=True,
        ).start()
        return jsonify({"message": f"Download em {file_format.upper()} iniciado"}), 202
    except Exception as e:
        with _state_lock:
            _active_downloads = max(0, _active_downloads - 1)
            _progress = None
        logging.error(f"Erro ao iniciar o download: {str(e)}")
        return jsonify({"error": str(e)}), 400


@app.route('/cancel-download', methods=['POST'])
def cancel_download():
    with _state_lock:
        if _active_downloads > 0:
            _cancel_event.set()
            return jsonify({'message': 'Cancelando download...'})
    return jsonify({'message': 'Nenhum download ativo.'})


# Endpoint para listar histórico e arquivos baixados
@app.route('/list-downloads', methods=['GET'])
def list_downloads():
    try:
        videos = _get_merged_history()
        with _state_lock:
            downloading = _active_downloads > 0
            last_error = _last_error
            cancelled = _last_cancelled
            progress = _progress
        return jsonify({
            'videos': videos,
            'downloading': downloading,
            'last_error': last_error,
            'cancelled': cancelled,
            'progress': progress,
            'download_dir': DOWNLOAD_FOLDER,
        })
    except Exception as e:
        logging.error(f"Erro ao listar os arquivos: {str(e)}")
        return jsonify({'error': str(e)}), 500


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
