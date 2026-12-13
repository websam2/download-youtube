document.addEventListener("DOMContentLoaded", () => {
	const downloadForm = document.getElementById("download-form");
	const downloadBtn = document.getElementById("download-btn");
	const downloadBtnText = document.getElementById("download-btn-text");
	const urlInput = document.getElementById("playlist-url");
	const pasteUrlBtn = document.getElementById("paste-url-btn");
	const clearUrlBtn = document.getElementById("clear-url-btn");
	const formatRadios = document.querySelectorAll('input[name="format"]');
	const qualitySelect = document.getElementById("quality-select");

	const themeToggleBtn = document.getElementById("theme-toggle-btn");
	const themeIconSun = document.getElementById("theme-icon-sun");
	const themeIconMoon = document.getElementById("theme-icon-moon");
	const themeLabel = document.getElementById("theme-label");

	const statusBanner = document.getElementById("status-banner");
	const statusText = document.getElementById("status-text");
	const statusPercent = document.getElementById("status-percent");
	const cancelDownloadBtn = document.getElementById("cancel-download-btn");
	const progressTrack = document.getElementById("progress-track");
	const progressFill = document.getElementById("progress-fill");

	const playerSection = document.getElementById("player-section");
	const playerBadge = document.getElementById("player-badge");
	const playerTitle = document.getElementById("player-title");
	const playerSubtitle = document.getElementById("player-subtitle");
	const autoNextBtn = document.getElementById("auto-next-btn");
	const shuffleBtn = document.getElementById("shuffle-btn");
	const repeatBtn = document.getElementById("repeat-btn");
	const prevTrackBtn = document.getElementById("prev-track-btn");
	const nextTrackBtn = document.getElementById("next-track-btn");
	const closePlayerBtn = document.getElementById("close-player-btn");
	const videoWrapper = document.getElementById("video-wrapper");
	const videoPlayer = document.getElementById("video-player");
	const audioWrapper = document.getElementById("audio-wrapper");
	const audioPlayer = document.getElementById("audio-player");

	const miniPlayer = document.getElementById("mini-player");
	const miniTitle = document.getElementById("mini-title");
	const miniTime = document.getElementById("mini-time");
	const miniPrevBtn = document.getElementById("mini-prev-btn");
	const miniPlayBtn = document.getElementById("mini-play-btn");
	const miniIconPlay = document.getElementById("mini-icon-play");
	const miniIconPause = document.getElementById("mini-icon-pause");
	const miniNextBtn = document.getElementById("mini-next-btn");
	const miniSeek = document.getElementById("mini-seek");
	const miniCloseBtn = document.getElementById("mini-close-btn");

	const downloadsDiv = document.getElementById("downloads");
	const historySummary = document.getElementById("history-summary");
	const openFolderBtn = document.getElementById("open-folder-btn");
	const historySearch = document.getElementById("history-search");
	const historySort = document.getElementById("history-sort");
	const viewListBtn = document.getElementById("view-list-btn");
	const viewGridBtn = document.getElementById("view-grid-btn");
	const filterTabs = document.querySelectorAll(".filter-tab");
	const countAll = document.getElementById("count-all");
	const countMp3 = document.getElementById("count-mp3");
	const countMp4 = document.getElementById("count-mp4");
	const toastContainer = document.getElementById("toast-container");

	const QUALITY_OPTIONS = {
		mp4: [
			{ value: "best", label: "Qualidade: Máxima" },
			{ value: "1080", label: "Qualidade: 1080p" },
			{ value: "720", label: "Qualidade: 720p" },
			{ value: "480", label: "Qualidade: 480p" },
		],
		mp3: [
			{ value: "192", label: "Qualidade: 192 kbps" },
			{ value: "320", label: "Qualidade: 320 kbps" },
			{ value: "128", label: "Qualidade: 128 kbps" },
		],
	};

	let allItems = [];
	let currentDownloadDir = "";
	let activeFilter = "all";
	let searchQuery = "";
	let sortBy = "newest";
	let viewMode = localStorage.getItem("yms_view_mode") || "list";
	let currentPlayingFilename = null;
	let pendingDeleteFilename = null;
	let pollTimer = null;
	let wasDownloading = false;

	let autoNext = true;
	let shuffleMode = false;
	let repeatMode = "off"; // 'off' | 'all' | 'one'

	function showToast(message, type = "info") {
		if (!toastContainer) return;
		const toast = document.createElement("div");
		toast.className = `toast${type === "success" ? " is-success" : type === "error" ? " is-error" : ""}`;
		toast.textContent = message;
		toastContainer.appendChild(toast);
		setTimeout(() => {
			toast.remove();
		}, 3200);
	}

	function applyTheme(theme) {
		const isLight = theme === "light";
		document.documentElement.setAttribute("data-theme", isLight ? "light" : "dark");
		themeIconSun.hidden = !isLight;
		themeIconMoon.hidden = isLight;
		themeLabel.textContent = isLight ? "Tema escuro" : "Tema claro";
		localStorage.setItem("yms_theme", isLight ? "light" : "dark");
	}

	function applyViewMode(mode) {
		viewMode = mode === "grid" ? "grid" : "list";
		localStorage.setItem("yms_view_mode", viewMode);
		downloadsDiv.classList.toggle("is-grid", viewMode === "grid");
		viewListBtn.classList.toggle("active", viewMode === "list");
		viewGridBtn.classList.toggle("active", viewMode === "grid");
	}

	function getSelectedFormat() {
		const checked = document.querySelector('input[name="format"]:checked');
		return checked ? checked.value : "mp4";
	}

	function populateQualityOptions(fmt) {
		const options = QUALITY_OPTIONS[fmt] || QUALITY_OPTIONS.mp4;
		qualitySelect.innerHTML = "";
		options.forEach((opt) => {
			const el = document.createElement("option");
			el.value = opt.value;
			el.textContent = opt.label;
			qualitySelect.appendChild(el);
		});
	}

	function formatBytes(bytes) {
		if (!bytes || bytes <= 0) return "0 B";
		const units = ["B", "KB", "MB", "GB"];
		const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
		const val = bytes / Math.pow(1024, idx);
		return `${val.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
	}

	function formatDuration(seconds) {
		if (seconds === null || seconds === undefined || Number.isNaN(seconds) || seconds < 0) return null;
		const total = Math.floor(seconds);
		const hrs = Math.floor(total / 3600);
		const mins = Math.floor((total % 3600) / 60);
		const secs = total % 60;
		const pad = (n) => String(n).padStart(2, "0");
		return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
	}

	function formatDate(iso) {
		if (!iso) return "";
		const d = new Date(iso);
		if (Number.isNaN(d.getTime())) return "";
		return d.toLocaleString("pt-BR", {
			day: "2-digit",
			month: "2-digit",
			year: "numeric",
			hour: "2-digit",
			minute: "2-digit",
		});
	}

	function showStatus(message, { type = "info", percent = null, showBar = false, showCancel = false } = {}) {
		statusBanner.hidden = false;
		statusBanner.classList.remove("is-error", "is-success");
		if (type === "error") statusBanner.classList.add("is-error");
		if (type === "success") statusBanner.classList.add("is-success");

		statusText.textContent = message;
		statusPercent.textContent = percent !== null && percent !== undefined ? `${percent}%` : "";
		cancelDownloadBtn.hidden = !showCancel;
		progressTrack.hidden = !showBar;
		if (showBar) {
			progressFill.style.width = `${Math.max(0, Math.min(100, percent || 0))}%`;
		}
	}

	function schedulePoll() {
		if (pollTimer) return;
		pollTimer = setInterval(fetchHistory, 1800);
	}

	function stopPoll() {
		if (pollTimer) {
			clearInterval(pollTimer);
			pollTimer = null;
		}
	}

	function getFilteredItems() {
		const filtered = allItems.filter((item) => {
			if (activeFilter !== "all" && item.format !== activeFilter) return false;
			if (searchQuery) {
				const q = searchQuery.toLowerCase();
				const titleMatch = (item.title || "").toLowerCase().includes(q);
				const fileMatch = (item.filename || "").toLowerCase().includes(q);
				return titleMatch || fileMatch;
			}
			return true;
		});

		const sorted = [...filtered];
		if (sortBy === "title") {
			sorted.sort((a, b) => (a.title || a.filename).localeCompare(b.title || b.filename, "pt-BR"));
		} else if (sortBy === "size") {
			sorted.sort((a, b) => (b.size_bytes || 0) - (a.size_bytes || 0));
		} else {
			sorted.sort((a, b) => (b.downloaded_at || "").localeCompare(a.downloaded_at || ""));
		}
		return sorted;
	}

	function updateMiniPlayerVisibility(isAudio) {
		if (isAudio && currentPlayingFilename) {
			miniPlayer.hidden = false;
			document.body.classList.add("has-mini-player");
		} else {
			miniPlayer.hidden = true;
			document.body.classList.remove("has-mini-player");
		}
	}

	function syncMiniPlayIcon() {
		const paused = audioPlayer.paused;
		miniIconPlay.hidden = !paused;
		miniIconPause.hidden = paused;
	}

	function syncMiniTime() {
		const cur = formatDuration(audioPlayer.currentTime || 0) || "00:00";
		const dur = Number.isFinite(audioPlayer.duration) ? formatDuration(audioPlayer.duration) : "00:00";
		miniTime.textContent = `${cur} / ${dur}`;
		if (Number.isFinite(audioPlayer.duration) && audioPlayer.duration > 0) {
			miniSeek.value = String(Math.round((audioPlayer.currentTime / audioPlayer.duration) * 100));
		} else {
			miniSeek.value = "0";
		}
	}

	function stopMediaElements() {
		videoPlayer.pause();
		videoPlayer.removeAttribute("src");
		videoPlayer.load();
		audioPlayer.pause();
		audioPlayer.removeAttribute("src");
		audioPlayer.load();
	}

	function closePlayer() {
		stopMediaElements();
		currentPlayingFilename = null;
		playerSection.hidden = true;
		updateMiniPlayerVisibility(false);
		renderHistory();
	}

	function playItem(item) {
		if (!item) return;
		const streamUrl = `/downloads/${encodeURIComponent(item.filename)}`;
		stopMediaElements();

		currentPlayingFilename = item.filename;
		playerSection.hidden = false;

		const isMp3 = item.format === "mp3";
		playerBadge.textContent = item.format.toUpperCase();
		playerBadge.className = `badge ${isMp3 ? "badge-mp3" : "badge-mp4"}`;
		playerTitle.textContent = item.title || item.filename;

		const metaParts = [formatBytes(item.size_bytes)];
		const dur = formatDuration(item.duration);
		if (dur) metaParts.push(dur);
		const dt = formatDate(item.downloaded_at);
		if (dt) metaParts.push(dt);
		playerSubtitle.textContent = metaParts.join(" • ");

		if (isMp3) {
			videoWrapper.hidden = true;
			audioWrapper.hidden = false;
			miniTitle.textContent = item.title || item.filename;
			updateMiniPlayerVisibility(true);
			audioPlayer.src = streamUrl;
			audioPlayer.play().catch(() => {});
			syncMiniPlayIcon();
			syncMiniTime();
		} else {
			audioWrapper.hidden = true;
			videoWrapper.hidden = false;
			updateMiniPlayerVisibility(false);
			videoPlayer.src = streamUrl;
			videoPlayer.play().catch(() => {});
		}

		updatePlayerNavButtons();
		renderHistory();
		playerSection.scrollIntoView({ behavior: "smooth", block: "nearest" });
	}

	function playNextTrack(fromEnded = false) {
		const list = getFilteredItems();
		if (list.length === 0) return;
		const idx = list.findIndex((i) => i.filename === currentPlayingFilename);

		if (fromEnded && repeatMode === "one" && idx !== -1) {
			playItem(list[idx]);
			return;
		}

		if (shuffleMode && list.length > 1) {
			let nextIdx = idx;
			while (nextIdx === idx) {
				nextIdx = Math.floor(Math.random() * list.length);
			}
			playItem(list[nextIdx]);
			return;
		}

		if (idx !== -1 && idx < list.length - 1) {
			playItem(list[idx + 1]);
		} else if (repeatMode === "all" && list.length > 0) {
			playItem(list[0]);
		}
	}

	function playPrevTrack() {
		const list = getFilteredItems();
		const idx = list.findIndex((i) => i.filename === currentPlayingFilename);
		if (idx > 0) {
			playItem(list[idx - 1]);
		} else if (repeatMode === "all" && list.length > 0) {
			playItem(list[list.length - 1]);
		}
	}

	function updatePlayerNavButtons() {
		const list = getFilteredItems();
		const idx = list.findIndex((i) => i.filename === currentPlayingFilename);
		const hasWrap = repeatMode === "all" || shuffleMode;
		const disablePrev = !hasWrap && idx <= 0;
		const disableNext = !hasWrap && (idx === -1 || idx >= list.length - 1);
		prevTrackBtn.disabled = disablePrev;
		nextTrackBtn.disabled = disableNext;
		miniPrevBtn.disabled = disablePrev;
		miniNextBtn.disabled = disableNext;
	}

	function copyText(text, okMessage) {
		if (navigator.clipboard && navigator.clipboard.writeText) {
			navigator.clipboard.writeText(text)
				.then(() => showToast(okMessage, "success"))
				.catch(() => showToast("Não foi possível copiar.", "error"));
		} else {
			showToast("Área de transferência indisponível.", "error");
		}
	}

	function deleteItem(filename) {
		fetch(`/downloads/${encodeURIComponent(filename)}`, { method: "DELETE" })
			.then((res) => {
				if (!res.ok) throw new Error("Falha ao excluir arquivo.");
				if (currentPlayingFilename === filename) {
					closePlayer();
				}
				pendingDeleteFilename = null;
				showToast("Arquivo removido do histórico.", "info");
				fetchHistory();
			})
			.catch((err) => {
				showStatus(err.message, { type: "error" });
			});
	}

	function renderHistory() {
		const mp3Count = allItems.filter((i) => i.format === "mp3").length;
		const mp4Count = allItems.filter((i) => i.format === "mp4").length;
		countAll.textContent = allItems.length;
		countMp3.textContent = mp3Count;
		countMp4.textContent = mp4Count;
		const folderSuffix = currentDownloadDir ? ` • Pasta: ${currentDownloadDir}` : "";
		historySummary.textContent = `${allItems.length} ${allItems.length === 1 ? "arquivo salvo" : "arquivos salvos"}${folderSuffix}`;

		const filtered = getFilteredItems();
		downloadsDiv.innerHTML = "";

		if (filtered.length === 0) {
			const empty = document.createElement("div");
			empty.className = "empty-state";
			empty.textContent =
				allItems.length === 0
					? "Seu histórico está vazio. Cole uma URL acima para baixar em MP4 ou MP3."
					: "Nenhum item corresponde ao filtro ou busca atual.";
			downloadsDiv.appendChild(empty);
			updatePlayerNavButtons();
			return;
		}

		filtered.forEach((item) => {
			const row = document.createElement("div");
			const isPlaying = item.filename === currentPlayingFilename;
			row.className = `history-item${isPlaying ? " is-playing" : ""}`;

			const main = document.createElement("div");
			main.className = "item-main";

			const badge = document.createElement("span");
			badge.className = `badge ${item.format === "mp3" ? "badge-mp3" : "badge-mp4"}`;
			badge.textContent = item.format.toUpperCase();

			const info = document.createElement("div");
			info.className = "item-info";

			const title = document.createElement("div");
			title.className = "item-title";
			title.textContent = item.title || item.filename;
			title.title = item.filename;

			const metaParts = [formatBytes(item.size_bytes)];
			const dur = formatDuration(item.duration);
			if (dur) metaParts.push(dur);
			const dt = formatDate(item.downloaded_at);
			if (dt) metaParts.push(dt);

			const meta = document.createElement("div");
			meta.className = "item-meta";
			meta.textContent = metaParts.join(" • ");

			info.appendChild(title);
			info.appendChild(meta);
			main.appendChild(badge);
			main.appendChild(info);

			const actions = document.createElement("div");
			actions.className = "item-actions";

			const playBtn = document.createElement("button");
			playBtn.type = "button";
			playBtn.className = "play-btn";
			playBtn.textContent = isPlaying
				? "Reproduzindo"
				: item.format === "mp3"
					? "Ouvir"
					: "Assistir";
			playBtn.addEventListener("click", () => playItem(item));

			const downloadLink = document.createElement("a");
			downloadLink.className = "ghost-btn";
			downloadLink.href = `/downloads/${encodeURIComponent(item.filename)}?download=1`;
			downloadLink.download = item.filename;
			downloadLink.textContent = "Baixar";

			actions.appendChild(playBtn);
			actions.appendChild(downloadLink);

			if (item.source_url) {
				const copyBtn = document.createElement("button");
				copyBtn.type = "button";
				copyBtn.className = "ghost-btn";
				copyBtn.title = item.source_url;
				copyBtn.textContent = "Copiar URL";
				copyBtn.addEventListener("click", () => copyText(item.source_url, "URL original copiada!"));
				actions.appendChild(copyBtn);
			}

			const deleteBtn = document.createElement("button");
			deleteBtn.type = "button";
			const isConfirming = pendingDeleteFilename === item.filename;
			deleteBtn.className = `danger-btn${isConfirming ? " confirming" : ""}`;
			deleteBtn.textContent = isConfirming ? "Confirmar?" : "Excluir";
			deleteBtn.addEventListener("click", () => {
				if (pendingDeleteFilename === item.filename) {
					deleteItem(item.filename);
				} else {
					pendingDeleteFilename = item.filename;
					renderHistory();
				}
			});

			actions.appendChild(deleteBtn);

			row.appendChild(main);
			row.appendChild(actions);
			downloadsDiv.appendChild(row);
		});

		updatePlayerNavButtons();
	}

	function fetchHistory() {
		fetch("/list-downloads")
			.then((response) => response.json())
			.then((data) => {
				allItems = data.videos || [];
				currentDownloadDir = data.download_dir || "";
				renderHistory();

				if (data.downloading) {
					wasDownloading = true;
					const prog = data.progress || {};
					const countPrefix = prog.total > 1 && prog.index > 0 ? `[${prog.index}/${prog.total}] ` : "";
					const actionLabel =
						prog.status === "converting"
							? "Convertendo para MP3"
							: prog.status === "downloading"
								? "Baixando"
								: "Preparando";
					const titleText = prog.title ? `: ${prog.title}` : "...";
					showStatus(`${countPrefix}${actionLabel}${titleText}`, {
						percent: prog.percent,
						showBar: true,
						showCancel: true,
					});
					schedulePoll();
				} else {
					stopPoll();
					if (data.last_error) {
						showStatus(data.last_error, { type: "error" });
					} else if (wasDownloading && data.cancelled) {
						showStatus("Download cancelado.", { type: "info" });
						showToast("Download cancelado.", "info");
					} else if (wasDownloading) {
						showStatus("Download concluído e adicionado ao histórico!", { type: "success" });
						showToast("Download concluído!", "success");
					}
					wasDownloading = false;
				}
			})
			.catch((error) => {
				console.error("Erro ao listar histórico:", error);
				stopPoll();
			});
	}

	// Eventos de tema e visualização
	applyTheme(localStorage.getItem("yms_theme") || "dark");
	applyViewMode(viewMode);
	populateQualityOptions(getSelectedFormat());

	themeToggleBtn.addEventListener("click", () => {
		const current = document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark";
		applyTheme(current === "light" ? "dark" : "light");
	});

	viewListBtn.addEventListener("click", () => applyViewMode("list"));
	viewGridBtn.addEventListener("click", () => applyViewMode("grid"));

	formatRadios.forEach((radio) => {
		radio.addEventListener("change", () => {
			const fmt = getSelectedFormat();
			downloadBtnText.textContent = `Baixar ${fmt.toUpperCase()}`;
			populateQualityOptions(fmt);
		});
	});

	urlInput.addEventListener("input", () => {
		clearUrlBtn.hidden = urlInput.value.length === 0;
	});

	if (pasteUrlBtn) {
		pasteUrlBtn.addEventListener("click", () => {
			if (navigator.clipboard && navigator.clipboard.readText) {
				navigator.clipboard.readText()
					.then((text) => {
						if (!text || !text.trim()) {
							showToast("A área de transferência está vazia.", "info");
							return;
						}
						urlInput.value = text.trim();
						clearUrlBtn.hidden = false;
						urlInput.focus();
						showToast("URL colada!", "success");
					})
					.catch(() => {
						showToast("Permita o acesso à área de transferência ou cole com Ctrl+V.", "error");
					});
			} else {
				showToast("Use Ctrl+V para colar a URL.", "info");
			}
		});
	}

	clearUrlBtn.addEventListener("click", () => {
		urlInput.value = "";
		clearUrlBtn.hidden = true;
		urlInput.focus();
	});

	cancelDownloadBtn.addEventListener("click", () => {
		cancelDownloadBtn.disabled = true;
		fetch("/cancel-download", { method: "POST" })
			.then((res) => res.json())
			.then((data) => {
				showStatus(data.message || "Cancelando download...", { showBar: true });
			})
			.catch(() => {
				showToast("Não foi possível cancelar o download.", "error");
			})
			.finally(() => {
				cancelDownloadBtn.disabled = false;
			});
	});

	filterTabs.forEach((tab) => {
		tab.addEventListener("click", () => {
			filterTabs.forEach((t) => t.classList.remove("active"));
			tab.classList.add("active");
			activeFilter = tab.dataset.filter;
			renderHistory();
		});
	});

	historySearch.addEventListener("input", () => {
		searchQuery = historySearch.value.trim();
		renderHistory();
	});

	historySort.addEventListener("change", () => {
		sortBy = historySort.value;
		renderHistory();
	});

	autoNextBtn.addEventListener("click", () => {
		autoNext = !autoNext;
		autoNextBtn.classList.toggle("is-toggled", autoNext);
		showToast(autoNext ? "Reprodução contínua ativada." : "Reprodução contínua desativada.", "info");
	});

	shuffleBtn.addEventListener("click", () => {
		shuffleMode = !shuffleMode;
		shuffleBtn.classList.toggle("is-toggled", shuffleMode);
		updatePlayerNavButtons();
	});

	repeatBtn.addEventListener("click", () => {
		repeatMode = repeatMode === "off" ? "all" : repeatMode === "all" ? "one" : "off";
		repeatBtn.classList.toggle("is-toggled", repeatMode !== "off");
		repeatBtn.textContent =
			repeatMode === "one" ? "Repetir 1" : repeatMode === "all" ? "Repetir tudo" : "Repetir";
		updatePlayerNavButtons();
	});

	prevTrackBtn.addEventListener("click", playPrevTrack);
	nextTrackBtn.addEventListener("click", () => playNextTrack(false));
	closePlayerBtn.addEventListener("click", closePlayer);

	// Controles do Mini-Player
	miniPrevBtn.addEventListener("click", playPrevTrack);
	miniNextBtn.addEventListener("click", () => playNextTrack(false));
	miniCloseBtn.addEventListener("click", closePlayer);
	miniPlayBtn.addEventListener("click", () => {
		if (audioPlayer.paused) {
			audioPlayer.play().catch(() => {});
		} else {
			audioPlayer.pause();
		}
	});
	miniSeek.addEventListener("input", () => {
		if (Number.isFinite(audioPlayer.duration) && audioPlayer.duration > 0) {
			audioPlayer.currentTime = (Number(miniSeek.value) / 100) * audioPlayer.duration;
		}
	});

	audioPlayer.addEventListener("play", syncMiniPlayIcon);
	audioPlayer.addEventListener("pause", syncMiniPlayIcon);
	audioPlayer.addEventListener("timeupdate", syncMiniTime);
	audioPlayer.addEventListener("loadedmetadata", syncMiniTime);

	audioPlayer.addEventListener("ended", () => {
		if (autoNext || repeatMode !== "off") {
			playNextTrack(true);
		}
	});

	videoPlayer.addEventListener("ended", () => {
		if (autoNext || repeatMode !== "off") {
			playNextTrack(true);
		}
	});

	if (openFolderBtn) {
		openFolderBtn.addEventListener("click", () => {
			fetch("/open-downloads-folder", { method: "POST" }).catch((err) => {
				showStatus(`Erro ao abrir pasta: ${err.message}`, { type: "error" });
			});
		});
	}

	downloadForm.addEventListener("submit", (event) => {
		event.preventDefault();
		const url = urlInput.value.trim();
		const format = getSelectedFormat();
		const quality = qualitySelect.value;

		if (!url) {
			showStatus("Por favor, insira uma URL válida.", { type: "error" });
			urlInput.focus();
			return;
		}

		wasDownloading = true;
		showStatus(`Iniciando download em ${format.toUpperCase()}...`, {
			percent: 0,
			showBar: true,
			showCancel: true,
		});
		downloadBtn.disabled = true;

		fetch("/download", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ url: url, format: format, quality: quality }),
		})
			.then((response) => {
				if (!response.ok) {
					return response.json().then((err) => {
						throw err;
					});
				}
				return response.json();
			})
			.then((data) => {
				showStatus(data.message || "Download iniciado...", {
					percent: 0,
					showBar: true,
					showCancel: true,
				});
				fetchHistory();
			})
			.catch((error) => {
				wasDownloading = false;
				showStatus(error.error || "Ocorreu um erro desconhecido.", { type: "error" });
			})
			.finally(() => {
				downloadBtn.disabled = false;
			});
	});

	fetchHistory();
});
