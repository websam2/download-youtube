import logging
import os
import shutil
import sys
import yt_dlp

SUPPORTED_FORMATS = {'mp4', 'mp3'}
SUPPORTED_MP4_QUALITIES = {'best', '1080', '720', '480'}
SUPPORTED_MP3_QUALITIES = {'128', '192', '320'}


class DownloadCancelledError(Exception):
    """Raised when the user cancels an active download."""
BASE_DIR = getattr(sys, '_MEIPASS', os.path.dirname(os.path.abspath(__file__)))
EXEC_DIR = os.path.dirname(sys.executable) if getattr(sys, 'frozen', False) else BASE_DIR


def _candidate_bin_dirs():
    """Return ordered candidate directories that may contain bundled binaries."""
    return [
        os.path.join(BASE_DIR, 'bin'),
        os.path.join(EXEC_DIR, 'bin'),
        EXEC_DIR,
    ]


def _resolve_ffmpeg_location():
    """Return the directory containing ffmpeg from bundled bins, PATH, or conda env."""
    for bin_dir in _candidate_bin_dirs():
        if os.path.exists(os.path.join(bin_dir, 'ffmpeg.exe')) or os.path.exists(os.path.join(bin_dir, 'ffmpeg')):
            return bin_dir

    ffmpeg_in_path = shutil.which('ffmpeg')
    if ffmpeg_in_path:
        return os.path.dirname(ffmpeg_in_path)

    conda_bin = os.path.join(sys.base_prefix, 'Library', 'bin')
    if os.path.exists(os.path.join(conda_bin, 'ffmpeg.exe')) or os.path.exists(os.path.join(conda_bin, 'ffmpeg')):
        return conda_bin

    return None


def _resolve_js_runtimes():
    """Return configured JavaScript runtimes for yt-dlp YouTube extraction."""
    runtimes = {}
    for bin_dir in _candidate_bin_dirs():
        bundled_node = os.path.join(bin_dir, 'node.exe')
        if os.path.exists(bundled_node):
            runtimes['node'] = {'path': bundled_node}
            break

    for name in ('deno', 'node', 'bun'):
        if name in runtimes:
            continue
        exe = shutil.which(name)
        if exe:
            runtimes[name] = {'path': exe}

    if 'node' not in runtimes:
        conda_node = os.path.join(sys.base_prefix, 'node.exe')
        if os.path.exists(conda_node):
            runtimes['node'] = {'path': conda_node}

    return runtimes or None


class _YdlLogger:
    """Logger adapter for yt-dlp that forwards logs and captures diagnostic lines."""

    def __init__(self):
        self.messages = []

    def debug(self, msg):
        if msg.startswith('[debug] '):
            logging.debug(msg)
        else:
            self.info(msg)

    def info(self, msg):
        logging.info(msg)

    def warning(self, msg):
        self.messages.append(msg)
        logging.warning(msg)

    def error(self, msg):
        self.messages.append(msg)
        logging.error(msg)


def _format_download_error(raw_error, captured_messages=None):
    """Map yt-dlp technical errors to clear Portuguese messages advising to use another link."""
    text = str(raw_error or '').strip()
    combined = '\n'.join([text, *(captured_messages or [])]).lower()

    if 'sabr' in combined or 'po token' in combined or 'only images are available' in combined:
        return (
            "O YouTube restringiu os streams diretos deste vídeo. "
            "Por favor, busque outro link para baixar."
        )

    if 'please sign in' in combined or 'sign in to confirm' in combined or 'use --cookies' in combined:
        return (
            "Este vídeo exige autenticação no YouTube. "
            "Por favor, busque outro link público para baixar."
        )

    if 'private video' in combined:
        return "Este vídeo é privado no YouTube. Por favor, busque outro link público para baixar."

    if 'this video is not available' in combined or 'video unavailable' in combined:
        return (
            "Vídeo indisponível ou restrito pelo YouTube. "
            "Por favor, busque outro link para baixar."
        )

    if 'requested format is not available' in combined:
        return (
            "Nenhum formato compatível ficou disponível para este vídeo no YouTube. "
            "Por favor, busque outro link para baixar."
        )

    if text.startswith('ERROR:'):
        text = text[len('ERROR:'):].strip()
    return text or "Falha desconhecida ao baixar o conteúdo."


def _build_ydl_opts(
    file_format,
    ffmpeg_location,
    progress_hook=None,
    js_runtimes=None,
    prefer_hls=False,
    download_dir='downloads',
    logger=None,
    quality=None,
):
    """Build yt-dlp options for the requested output format ('mp4' or 'mp3') and quality."""
    def _default_hook(d):
        if d.get('status') == 'downloading':
            logging.info(f"Baixando: {d.get('filename')}")
        if progress_hook:
            progress_hook(d)

    ydl_opts = {
        'outtmpl': os.path.join(download_dir, '%(title)s.%(ext)s'),
        'logger': logger or logging.getLogger(),
        'progress_hooks': [_default_hook],
    }

    if ffmpeg_location:
        ydl_opts['ffmpeg_location'] = ffmpeg_location
    if js_runtimes:
        ydl_opts['js_runtimes'] = js_runtimes

    if file_format == 'mp3':
        if not ffmpeg_location:
            raise RuntimeError("ffmpeg não encontrado para conversão em MP3.")
        mp3_quality = quality if quality in SUPPORTED_MP3_QUALITIES else '192'
        ydl_opts['format'] = (
            'bestaudio[protocol^=m3u8]/best[protocol^=m3u8]/best'
            if prefer_hls else
            'bestaudio/best'
        )
        ydl_opts['postprocessors'] = [{
            'key': 'FFmpegExtractAudio',
            'preferredcodec': 'mp3',
            'preferredquality': mp3_quality,
        }]
    else:
        cap = f'[height<={quality}]' if quality in {'1080', '720', '480'} else ''
        if prefer_hls:
            ydl_opts['format'] = (
                f'bestvideo[ext=mp4]{cap}[protocol^=m3u8]+bestaudio[protocol^=m3u8]/'
                f'best[ext=mp4]{cap}[protocol^=m3u8]/'
                f'bestvideo{cap}[protocol^=m3u8]+bestaudio[protocol^=m3u8]/best{cap}/best'
            )
        elif ffmpeg_location:
            ydl_opts['format'] = (
                f'bestvideo[ext=mp4]{cap}+bestaudio[ext=m4a]/'
                f'bestvideo{cap}+bestaudio/best[ext=mp4]{cap}/best{cap}/best'
            )
        else:
            ydl_opts['format'] = f'best[ext=mp4]{cap}/best{cap}/best'

        if ffmpeg_location:
            ydl_opts['merge_output_format'] = 'mp4'

    return ydl_opts


def _resolve_output_filename(ydl, info, file_format):
    """Determine the final saved filename on disk for a downloaded entry."""
    prepared = ydl.prepare_filename(info)
    base, _ = os.path.splitext(prepared)
    candidate = f"{base}.{file_format}"
    if os.path.exists(candidate):
        return os.path.basename(candidate)
    if os.path.exists(prepared):
        return os.path.basename(prepared)
    return os.path.basename(candidate)


def download_playlist(
    url,
    file_format='mp4',
    on_item_downloaded=None,
    on_progress=None,
    download_dir='downloads',
    quality=None,
    cancel_event=None,
):
    """Download a YouTube playlist or video in the specified format ('mp4' or 'mp3')."""
    file_format = (file_format or 'mp4').lower()
    if file_format not in SUPPORTED_FORMATS:
        raise ValueError(f"Formato não suportado: {file_format}. Use 'mp4' ou 'mp3'.")

    downloaded_videos = []
    ydl_logger = _YdlLogger()

    try:
        os.makedirs(download_dir, exist_ok=True)

        ffmpeg_location = _resolve_ffmpeg_location()
        js_runtimes = _resolve_js_runtimes()
        current_item = {'title': '', 'index': 0, 'total': 1}

        def _check_cancelled():
            if cancel_event and cancel_event.is_set():
                raise DownloadCancelledError("Download cancelado pelo usuário.")

        def _handle_progress(d):
            _check_cancelled()
            if not on_progress:
                return
            status = d.get('status')
            total = d.get('total_bytes') or d.get('total_bytes_estimate') or 0
            downloaded = d.get('downloaded_bytes') or 0
            percent = round((downloaded / total) * 100, 1) if total > 0 else None
            on_progress({
                'status': 'converting' if status == 'finished' and file_format == 'mp3' else status,
                'title': current_item['title'],
                'index': current_item['index'],
                'total': current_item['total'],
                'percent': percent,
            })

        ydl_opts = _build_ydl_opts(
            file_format,
            ffmpeg_location,
            progress_hook=_handle_progress,
            js_runtimes=js_runtimes,
            download_dir=download_dir,
            logger=ydl_logger,
            quality=quality,
        )

        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            _check_cancelled()
            info_dict = ydl.extract_info(url, download=False)
            _check_cancelled()
            if 'entries' in info_dict:
                entries = [entry for entry in info_dict['entries'] if entry]
            elif info_dict and 'webpage_url' in info_dict:
                entries = [info_dict]
            else:
                raise ValueError(
                    "Não foi possível obter os vídeos. Verifique se a URL está correta e pública."
                )

            if not entries:
                raise ValueError("Nenhum vídeo disponível encontrado na URL informada.")

            total_entries = len(entries)
            last_item_error = None
            for idx, entry in enumerate(entries, start=1):
                _check_cancelled()
                title = entry.get('title', 'Título desconhecido')
                current_item.update({'title': title, 'index': idx, 'total': total_entries})
                if on_progress:
                    on_progress({
                        'status': 'starting',
                        'title': title,
                        'index': idx,
                        'total': total_entries,
                        'percent': 0,
                    })

                try:
                    video_url = entry['webpage_url']
                    try:
                        downloaded_info = ydl.extract_info(video_url, download=True)
                        active_ydl = ydl
                    except yt_dlp.utils.DownloadError as dl_err:
                        _check_cancelled()
                        err_msg = str(dl_err)
                        if '403' not in err_msg and 'Requested format is not available' not in err_msg:
                            raise
                        logging.warning("Falha no stream padrão; tentando fallback HLS (m3u8)...")
                        hls_opts = _build_ydl_opts(
                            file_format,
                            ffmpeg_location,
                            progress_hook=_handle_progress,
                            js_runtimes=js_runtimes,
                            prefer_hls=True,
                            download_dir=download_dir,
                            logger=ydl_logger,
                            quality=quality,
                        )
                        with yt_dlp.YoutubeDL(hls_opts) as hls_ydl:
                            downloaded_info = hls_ydl.extract_info(video_url, download=True)
                            active_ydl = hls_ydl

                    filename = _resolve_output_filename(active_ydl, downloaded_info, file_format)
                    item = {
                        'title': downloaded_info.get('title', title),
                        'filename': filename,
                        'format': os.path.splitext(filename)[1].lstrip('.').lower() or file_format,
                        'source_url': video_url,
                        'duration': downloaded_info.get('duration'),
                    }
                    downloaded_videos.append(item)
                    if on_item_downloaded:
                        on_item_downloaded(item)
                except DownloadCancelledError:
                    raise
                except Exception as e:
                    last_item_error = str(e)
                    logging.error(f"Erro ao baixar {title}: {str(e)}")

            if not downloaded_videos and last_item_error:
                raise RuntimeError(_format_download_error(last_item_error, ydl_logger.messages))

    except DownloadCancelledError:
        logging.info("Download cancelado pelo usuário.")
        raise
    except yt_dlp.utils.DownloadError as e:
        friendly = _format_download_error(e, ydl_logger.messages)
        logging.error(f"Erro ao processar o download: {friendly}")
        raise RuntimeError(friendly) from e
    except Exception as e:
        logging.error(f"Erro ao processar o download: {str(e)}")
        raise

    return downloaded_videos


