document.addEventListener("DOMContentLoaded", () => {
	const downloadForm = document.getElementById("download-form");
	const downloadBtn = document.getElementById("download-btn");
	const downloadBtnText = document.getElementById("download-btn-text");
	const urlInput = document.getElementById("playlist-url");
	const clearUrlBtn = document.getElementById("clear-url-btn");
	const formatRadios = document.querySelectorAll('input[name="format"]');

	const statusBanner = document.getElementById("status-banner");
	const statusText = document.getElementById("status-text");
	const statusPercent = document.getElementById("status-percent");
	const progressTrack = document.getElementById("progress-track");
	const progressFill = document.getElementById("progress-fill");

	const playerSection = document.getElementById("player-section");
	const playerBadge = document.getElementById("player-badge");
	const playerTitle = document.getElementById("player-title");
	const playerSubtitle = document.getElementById("player-subtitle");
	const prevTrackBtn = document.getElementById("prev-track-btn");
	const nextTrackBtn = document.getElementById("next-track-btn");
	const closePlayerBtn = document.getElementById("close-player-btn");
	const videoWrapper = document.getElementById("video-wrapper");
	const videoPlayer = document.getElementById("video-player");
	const audioWrapper = document.getElementById("audio-wrapper");
	const audioPlayer = document.getElementById("audio-player");

	const downloadsDiv = document.getElementById("downloads");
	const historySummary = document.getElementById("history-summary");
	const openFolderBtn = document.getElementById("open-folder-btn");
	const historySearch = document.getElementById("history-search");
	const cookiesFileInput = document.getElementById("cookies-file-input");
	const uploadCookiesBtn = document.getElementById("upload-cookies-btn");
	const removeCookiesBtn = document.getElementById("remove-cookies-btn");
	const cookiesStatusPill = document.getElementById("cookies-status-pill");
	const useCookiesToggle = document.getElementById("use-cookies-toggle");
	const filterTabs = document.querySelectorAll(".filter-tab");
	const countAll = document.getElementById("count-all");
	const countMp3 = document.getElementById("count-mp3");
	const countMp4 = document.getElementById("count-mp4");

	let allItems = [];
	let currentDownloadDir = "";
	let activeFilter = "all";
	let searchQuery = "";
	let currentPlayingFilename = null;
	let pendingDeleteFilename = null;
	let pollTimer = null;
	let wasDownloading = false;

	function getSelectedFormat() {
		const checked = document.querySelector('input[name="format"]:checked');
		return checked ? checked.value : "mp4";
	}

	function formatBytes(bytes) {
		if (!bytes || bytes <= 0) return "0 B";
		const units = ["B", "KB", "MB", "GB"];
		const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
		const val = bytes / Math.pow(1024, idx);
		return `${val.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
	}

	function formatDuration(seconds) {
		if (!seconds || seconds <= 0) return null;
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

	function showStatus(message, { type = "info", percent = null, showBar = false } = {}) {
		statusBanner.hidden = false;
		statusBanner.classList.remove("is-error", "is-success");
		if (type === "error") statusBanner.classList.add("is-error");
		if (type === "success") statusBanner.classList.add("is-success");

		statusText.textContent = message;
		statusPercent.textContent = percent !== null && percent !== undefined ? `${percent}%` : "";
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
		return allItems.filter((item) => {
			if (activeFilter !== "all" && item.format !== activeFilter) return false;
			if (searchQuery) {
				const q = searchQuery.toLowerCase();
				const titleMatch = (item.title || "").toLowerCase().includes(q);
				const fileMatch = (item.filename || "").toLowerCase().includes(q);
				return titleMatch || fileMatch;
			}
			return true;
		});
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
			audioPlayer.src = streamUrl;
			audioPlayer.play().catch(() => {});
		} else {
			audioWrapper.hidden = true;
			videoWrapper.hidden = false;
			videoPlayer.src = streamUrl;
			videoPlayer.play().catch(() => {});
		}

		updatePlayerNavButtons();
		renderHistory();
		playerSection.scrollIntoView({ behavior: "smooth", block: "nearest" });
	}

	function updatePlayerNavButtons() {
		const list = getFilteredItems();
		const idx = list.findIndex((i) => i.filename === currentPlayingFilename);
		prevTrackBtn.disabled = idx <= 0;
		nextTrackBtn.disabled = idx === -1 || idx >= list.length - 1;
	}

	function deleteItem(filename) {
		fetch(`/downloads/${encodeURIComponent(filename)}`, { method: "DELETE" })
			.then((res) => {
				if (!res.ok) throw new Error("Falha ao excluir arquivo.");
				if (currentPlayingFilename === filename) {
					closePlayer();
				}
				pendingDeleteFilename = null;
				fetchHistory();
			})
			.catch((err) => {
				showStatus(`Erro: ${err.message}`, { type: "error" });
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

			actions.appendChild(playBtn);
			actions.appendChild(downloadLink);
			actions.appendChild(deleteBtn);

			row.appendChild(main);
			row.appendChild(actions);
			downloadsDiv.appendChild(row);
		});

		updatePlayerNavButtons();
	}

	function updateCookiesUI(configured) {
		if (!cookiesStatusPill) return;
		if (configured) {
			cookiesStatusPill.textContent = "cookies.txt ativo";
			cookiesStatusPill.classList.add("is-active");
			removeCookiesBtn.hidden = false;
			useCookiesToggle.disabled = false;
		} else {
			cookiesStatusPill.textContent = "Não configurado";
			cookiesStatusPill.classList.remove("is-active");
			removeCookiesBtn.hidden = true;
			useCookiesToggle.disabled = true;
		}
	}

	function fetchHistory() {
		fetch("/list-downloads")
			.then((response) => response.json())
			.then((data) => {
				allItems = data.videos || [];
				currentDownloadDir = data.download_dir || "";
				updateCookiesUI(Boolean(data.cookies_configured));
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
					});
					schedulePoll();
				} else {
					stopPoll();
					if (data.last_error) {
						showStatus(data.last_error, { type: "error" });
					} else if (wasDownloading) {
						showStatus("Download concluído e adicionado ao histórico!", { type: "success" });
					}
					wasDownloading = false;
				}
			})
			.catch((error) => {
				console.error("Erro ao listar histórico:", error);
				stopPoll();
			});
	}

	formatRadios.forEach((radio) => {
		radio.addEventListener("change", () => {
			downloadBtnText.textContent = `Baixar ${getSelectedFormat().toUpperCase()}`;
		});
	});

	urlInput.addEventListener("input", () => {
		clearUrlBtn.hidden = urlInput.value.length === 0;
	});

	clearUrlBtn.addEventListener("click", () => {
		urlInput.value = "";
		clearUrlBtn.hidden = true;
		urlInput.focus();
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

	prevTrackBtn.addEventListener("click", () => {
		const list = getFilteredItems();
		const idx = list.findIndex((i) => i.filename === currentPlayingFilename);
		if (idx > 0) playItem(list[idx - 1]);
	});

	nextTrackBtn.addEventListener("click", () => {
		const list = getFilteredItems();
		const idx = list.findIndex((i) => i.filename === currentPlayingFilename);
		if (idx !== -1 && idx < list.length - 1) playItem(list[idx + 1]);
	});

	closePlayerBtn.addEventListener("click", closePlayer);

	if (openFolderBtn) {
		openFolderBtn.addEventListener("click", () => {
			fetch("/open-downloads-folder", { method: "POST" }).catch((err) => {
				showStatus(`Erro ao abrir pasta: ${err.message}`, { type: "error" });
			});
		});
	}

	if (uploadCookiesBtn && cookiesFileInput) {
		uploadCookiesBtn.addEventListener("click", () => cookiesFileInput.click());
		cookiesFileInput.addEventListener("change", () => {
			const file = cookiesFileInput.files[0];
			if (!file) return;
			const formData = new FormData();
			formData.append("file", file);

			fetch("/cookies", { method: "POST", body: formData })
				.then(async (res) => {
					const payload = await res.json();
					if (!res.ok) throw new Error(payload.error || "Falha ao enviar cookies.txt.");
					return payload;
				})
				.then((data) => {
					updateCookiesUI(Boolean(data.configured));
					useCookiesToggle.checked = true;
					showStatus(data.message || "cookies.txt salvo.", { type: "success" });
				})
				.catch((err) => {
					showStatus(err.message, { type: "error" });
				})
				.finally(() => {
					cookiesFileInput.value = "";
				});
		});
	}

	if (removeCookiesBtn) {
		removeCookiesBtn.addEventListener("click", () => {
			fetch("/cookies", { method: "DELETE" })
				.then((res) => res.json())
				.then((data) => {
					updateCookiesUI(Boolean(data.configured));
					showStatus(data.message || "cookies.txt removido.", { type: "info" });
				})
				.catch((err) => {
					showStatus(`Erro ao remover cookies: ${err.message}`, { type: "error" });
				});
		});
	}

	downloadForm.addEventListener("submit", (event) => {
		event.preventDefault();
		const url = urlInput.value.trim();
		const format = getSelectedFormat();
		const useCookies = useCookiesToggle ? useCookiesToggle.checked : true;

		if (!url) {
			showStatus("Por favor, insira uma URL válida.", { type: "error" });
			urlInput.focus();
			return;
		}

		wasDownloading = true;
		showStatus(`Iniciando download em ${format.toUpperCase()}...`, { percent: 0, showBar: true });
		downloadBtn.disabled = true;

		fetch("/download", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ url: url, format: format, use_cookies: useCookies }),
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
				showStatus(data.message || "Download iniciado...", { percent: 0, showBar: true });
				fetchHistory();
			})
			.catch((error) => {
				wasDownloading = false;
				showStatus(`Erro: ${error.error || "Ocorreu um erro desconhecido."}`, { type: "error" });
			})
			.finally(() => {
				downloadBtn.disabled = false;
			});
	});

	fetchHistory();
});
